import { deref, isObj, joinPointer, type Obj } from '../ref.js';
import type { RuleId } from '../rules.js';
import type { DiffContext, Direction } from './context.js';

/** Where in the API a schema lives, used for messages and pointers. */
export interface SchemaLocation {
  dir: Direction;
  operation: string;
  /** Human label of the root, e.g. "request body (application/json)". */
  where: string;
  /** Field path from the root, e.g. "owner.tags[]". Empty at the root. */
  field: string;
  basePointer: string;
  headPointer: string;
}

interface Side {
  node: Obj;
  pointer: string;
  ref?: string;
}

const MAX_DEPTH = 64;

export function diffSchema(ctx: DiffContext, oldRaw: unknown, newRaw: unknown, loc: SchemaLocation): void {
  walk(ctx, oldRaw, newRaw, loc, new Set(), 0);
}

function resolveSide(ctx: DiffContext, which: 'base' | 'head', raw: unknown, pointer: string): Side | undefined {
  const doc = which === 'base' ? ctx.base : ctx.head;
  const { node, ref } = deref(doc, raw);
  if (!node) return undefined;
  const flat = flattenAllOf(doc, node, 0);
  return { node: flat, pointer: ref ?? pointer, ...(ref ? { ref } : {}) };
}

/**
 * Merge `allOf` members into one schema so that composition via allOf (the common
 * "extends" pattern) diffs the same way as an inlined schema.
 */
export function flattenAllOf(doc: unknown, schema: Obj, depth: number): Obj {
  if (!Array.isArray(schema.allOf) || depth > 16) return schema;
  const { allOf, ...rest } = schema;
  const out: Obj = { ...rest };
  const props: Obj = isObj(rest.properties) ? { ...rest.properties } : {};
  const required = new Set<string>(Array.isArray(rest.required) ? (rest.required as string[]) : []);
  for (const member of allOf as unknown[]) {
    const { node } = deref(doc, member);
    if (!node) continue;
    const m = flattenAllOf(doc, node, depth + 1);
    if (isObj(m.properties)) Object.assign(props, m.properties);
    if (Array.isArray(m.required)) for (const r of m.required) required.add(String(r));
    for (const [k, v] of Object.entries(m)) {
      if (k !== 'properties' && k !== 'required' && !(k in out)) out[k] = v;
    }
  }
  if (Object.keys(props).length) out.properties = props;
  if (required.size) out.required = [...required];
  return out;
}

function at(loc: SchemaLocation): string {
  return loc.field ? `${loc.where}: \`${loc.field}\`` : loc.where;
}

function child(loc: SchemaLocation, o: Side, n: Side, seg: string[], field: string): SchemaLocation {
  return {
    ...loc,
    field,
    basePointer: joinPointer(o.pointer, ...seg),
    headPointer: joinPointer(n.pointer, ...seg),
  };
}

function walk(
  ctx: DiffContext,
  oldRaw: unknown,
  newRaw: unknown,
  loc: SchemaLocation,
  visited: Set<string>,
  depth: number,
): void {
  if (depth > MAX_DEPTH) return;
  const o = resolveSide(ctx, 'base', oldRaw, loc.basePointer);
  const n = resolveSide(ctx, 'head', newRaw, loc.headPointer);
  if (!o || !n) return;
  if (o.ref && n.ref) {
    const key = `${loc.dir}|${o.ref}|${n.ref}`;
    if (visited.has(key)) return; // recursive schema: already compared on this branch
    visited = new Set(visited).add(key);
  }
  const ev = { operation: loc.operation, pointer: n.pointer };
  const req = loc.dir === 'request';

  // One side is a oneOf/anyOf and the other is a plain schema (e.g. `User` became
  // `oneOf: [User, Bot]`). Treat the plain side as a single-variant union, otherwise
  // every property of the plain side would be reported as removed.
  const oKw = variantKeyword(o.node);
  const nKw = variantKeyword(n.node);
  if (!oKw !== !nKw) {
    const kw = (oKw ?? nKw)!;
    const ov = oKw ? (o.node[oKw] as unknown[]) : [oldRaw];
    const nv = nKw ? (n.node[nKw] as unknown[]) : [newRaw];
    diffVariantLists(ctx, ov, nv, kw, o, n, loc, visited, depth, !oKw, !nKw);
    return;
  }

  // ---- type --------------------------------------------------------------
  const ot = typesOf(o.node);
  const nt = typesOf(n.node);
  if (ot && nt) {
    const oNonNull = [...ot].filter((t) => t !== 'null');
    const nNonNull = [...nt].filter((t) => t !== 'null');
    const overlap = oNonNull.some((t) => covers(nt, t)) || nNonNull.some((t) => covers(ot, t));
    if (oNonNull.length && nNonNull.length && !overlap) {
      ctx.emit('type-changed', `${at(loc)} changed type from ${fmtTypes(ot)} to ${fmtTypes(nt)}`, {
        ...ev,
        before: [...ot],
        after: [...nt],
      });
      return; // nothing below is meaningful across incompatible types
    }
    const lost = [...ot].filter((t) => !covers(nt, t));
    const gained = [...nt].filter((t) => !covers(ot, t));
    if (lost.length) {
      const rule: RuleId = req ? 'request-type-narrowed' : 'response-type-narrowed';
      const what = lost.length === 1 && lost[0] === 'null' ? 'is no longer nullable' : `no longer allows ${lost.join(', ')}`;
      ctx.emit(rule, `${at(loc)} ${what}`, { ...ev, before: [...ot], after: [...nt] });
    }
    if (gained.length) {
      const rule: RuleId = req ? 'request-type-widened' : 'response-type-widened';
      const what = gained.length === 1 && gained[0] === 'null' ? 'became nullable' : `now also allows ${gained.join(', ')}`;
      ctx.emit(rule, `${at(loc)} ${what}`, { ...ev, before: [...ot], after: [...nt] });
    }
  }

  // ---- format ------------------------------------------------------------
  if (o.node.format !== n.node.format && o.node.format !== undefined && n.node.format !== undefined) {
    ctx.emit('format-changed', `${at(loc)} format changed from "${o.node.format}" to "${n.node.format}"`, {
      ...ev,
      before: o.node.format,
      after: n.node.format,
    });
  }

  // ---- enum --------------------------------------------------------------
  diffEnum(ctx, o.node, n.node, loc, ev);

  // ---- constraints -------------------------------------------------------
  diffConstraints(ctx, o.node, n.node, loc, ev);

  // ---- object properties -------------------------------------------------
  diffProperties(ctx, o, n, loc, visited, depth);

  // ---- additionalProperties ---------------------------------------------
  const oap = o.node.additionalProperties;
  const nap = n.node.additionalProperties;
  if (req && nap === false && oap !== false) {
    ctx.emit('request-additional-properties-disallowed', `${at(loc)} no longer accepts additional properties`, ev);
  }
  if (isObj(oap) && isObj(nap)) {
    walk(ctx, oap, nap, child(loc, o, n, ['additionalProperties'], `${loc.field}{*}`), visited, depth + 1);
  }

  // ---- arrays ------------------------------------------------------------
  if (o.node.items !== undefined && n.node.items !== undefined) {
    walk(ctx, o.node.items, n.node.items, child(loc, o, n, ['items'], `${loc.field}[]`), visited, depth + 1);
  }

  // ---- oneOf / anyOf -----------------------------------------------------
  for (const kw of ['oneOf', 'anyOf'] as const) {
    diffVariants(ctx, o, n, kw, loc, visited, depth);
  }
}

function diffProperties(
  ctx: DiffContext,
  o: Side,
  n: Side,
  loc: SchemaLocation,
  visited: Set<string>,
  depth: number,
): void {
  const req = loc.dir === 'request';
  const op = isObj(o.node.properties) ? o.node.properties : {};
  const np = isObj(n.node.properties) ? n.node.properties : {};
  const oreq = new Set(Array.isArray(o.node.required) ? (o.node.required as string[]) : []);
  const nreq = new Set(Array.isArray(n.node.required) ? (n.node.required as string[]) : []);
  // Properties that never travel in this direction are irrelevant to consumers.
  const hiddenFlag = req ? 'readOnly' : 'writeOnly';
  const hidden = (doc: unknown, raw: unknown): boolean => deref(doc, raw).node?.[hiddenFlag] === true;
  const fieldOf = (name: string) => (loc.field ? `${loc.field}.${name}` : name);

  for (const name of Object.keys(op)) {
    const field = fieldOf(name);
    const loc2 = child(loc, o, n, ['properties', name], field);
    if (!(name in np)) {
      if (hidden(ctx.base, op[name])) continue;
      const rule: RuleId = req ? 'request-property-removed' : 'response-property-removed';
      ctx.emit(rule, `${loc.where}: property \`${field}\` was removed`, {
        operation: loc.operation,
        pointer: loc2.basePointer,
      });
      continue;
    }
    if (hidden(ctx.base, op[name]) && hidden(ctx.head, np[name])) continue;
    if (hidden(ctx.head, np[name]) && !hidden(ctx.base, op[name])) {
      // e.g. a request field that became readOnly: effectively removed from this direction
      const rule: RuleId = req ? 'request-property-removed' : 'response-property-removed';
      ctx.emit(rule, `${loc.where}: property \`${field}\` became ${hiddenFlag}`, {
        operation: loc.operation,
        pointer: loc2.headPointer,
      });
      continue;
    }
    const wasReq = oreq.has(name);
    const isReq = nreq.has(name);
    if (!wasReq && isReq) {
      const rule: RuleId = req ? 'request-property-became-required' : 'response-property-became-required';
      ctx.emit(rule, `${loc.where}: property \`${field}\` became required`, {
        operation: loc.operation,
        pointer: loc2.headPointer,
      });
    } else if (wasReq && !isReq) {
      const rule: RuleId = req ? 'request-property-became-optional' : 'response-property-became-optional';
      ctx.emit(rule, `${loc.where}: property \`${field}\` became optional`, {
        operation: loc.operation,
        pointer: loc2.headPointer,
      });
    }
    walk(ctx, op[name], np[name], loc2, visited, depth + 1);
  }

  for (const name of Object.keys(np)) {
    if (name in op || hidden(ctx.head, np[name])) continue;
    const field = fieldOf(name);
    const pointer = joinPointer(n.pointer, 'properties', name);
    if (req) {
      const required = nreq.has(name);
      ctx.emit(
        required ? 'request-property-required-added' : 'request-property-optional-added',
        `${loc.where}: ${required ? 'required' : 'optional'} property \`${field}\` was added`,
        { operation: loc.operation, pointer },
      );
    } else {
      ctx.emit('response-property-added', `${loc.where}: property \`${field}\` was added`, {
        operation: loc.operation,
        pointer,
      });
    }
  }
}

function diffEnum(ctx: DiffContext, o: Obj, n: Obj, loc: SchemaLocation, ev: { operation: string; pointer: string }) {
  const oe = enumOf(o);
  const ne = enumOf(n);
  const req = loc.dir === 'request';
  if (oe && ne) {
    const nk = new Set(ne.map(key));
    const ok = new Set(oe.map(key));
    const removed = oe.filter((v) => !nk.has(key(v)));
    const added = ne.filter((v) => !ok.has(key(v)));
    if (removed.length) {
      ctx.emit(
        req ? 'request-enum-value-removed' : 'response-enum-value-removed',
        `${at(loc)} enum value${removed.length > 1 ? 's' : ''} ${fmtVals(removed)} removed`,
        { ...ev, before: removed },
      );
    }
    if (added.length) {
      ctx.emit(
        req ? 'request-enum-value-added' : 'response-enum-value-added',
        `${at(loc)} enum value${added.length > 1 ? 's' : ''} ${fmtVals(added)} added`,
        { ...ev, after: added },
      );
    }
  } else if (!oe && ne && req) {
    ctx.emit('request-enum-value-removed', `${at(loc)} is now restricted to ${fmtVals(ne)}`, { ...ev, after: ne });
  } else if (oe && !ne && !req) {
    ctx.emit('response-enum-value-added', `${at(loc)} is no longer restricted to ${fmtVals(oe)}`, { ...ev, before: oe });
  }
}

const UPPER = ['maxLength', 'maximum', 'exclusiveMaximum', 'maxItems', 'maxProperties'] as const;
const LOWER = ['minLength', 'minimum', 'exclusiveMinimum', 'minItems', 'minProperties'] as const;

function diffConstraints(
  ctx: DiffContext,
  o: Obj,
  n: Obj,
  loc: SchemaLocation,
  ev: { operation: string; pointer: string },
) {
  const tightened: string[] = [];
  const loosened: string[] = [];
  const num = (v: unknown) => (typeof v === 'number' ? v : undefined);
  for (const k of UPPER) {
    const a = num(o[k]);
    const b = num(n[k]);
    if (a === b) continue;
    if (b !== undefined && (a === undefined || b < a)) tightened.push(desc(k, a, b));
    else loosened.push(desc(k, a, b));
  }
  for (const k of LOWER) {
    const a = num(o[k]);
    const b = num(n[k]);
    if (a === b) continue;
    if (b !== undefined && (a === undefined || b > a)) tightened.push(desc(k, a, b));
    else loosened.push(desc(k, a, b));
  }
  if (o.pattern !== n.pattern) {
    if (n.pattern === undefined) loosened.push('pattern removed');
    else tightened.push(o.pattern === undefined ? `pattern ${n.pattern} added` : `pattern changed to ${n.pattern}`);
  }
  if (o.uniqueItems !== true && n.uniqueItems === true) tightened.push('uniqueItems added');
  if (o.uniqueItems === true && n.uniqueItems !== true) loosened.push('uniqueItems removed');

  const req = loc.dir === 'request';
  if (tightened.length) {
    ctx.emit(req ? 'request-constraint-tightened' : 'response-constraint-tightened', `${at(loc)}: ${tightened.join('; ')}`, ev);
  }
  if (loosened.length) {
    ctx.emit(req ? 'request-constraint-loosened' : 'response-constraint-loosened', `${at(loc)}: ${loosened.join('; ')}`, ev);
  }
}

function variantKeyword(s: Obj): 'oneOf' | 'anyOf' | undefined {
  if (Array.isArray(s.oneOf) && s.oneOf.length) return 'oneOf';
  if (Array.isArray(s.anyOf) && s.anyOf.length) return 'anyOf';
  return undefined;
}

function diffVariants(
  ctx: DiffContext,
  o: Side,
  n: Side,
  kw: 'oneOf' | 'anyOf',
  loc: SchemaLocation,
  visited: Set<string>,
  depth: number,
) {
  const ov = Array.isArray(o.node[kw]) ? (o.node[kw] as unknown[]) : undefined;
  const nv = Array.isArray(n.node[kw]) ? (n.node[kw] as unknown[]) : undefined;
  if (!ov || !nv) return;
  diffVariantLists(ctx, ov, nv, kw, o, n, loc, visited, depth, false, false);
}

const refName = (v: unknown) => (isObj(v) && typeof v.$ref === 'string' ? v.$ref : undefined);

/** How alike two schemas look (0..1), used to pair up unnamed or renamed variants. */
function similarity(ctx: DiffContext, a: unknown, b: unknown): number {
  const x = deref(ctx.base, a).node;
  const y = deref(ctx.head, b).node;
  if (!x || !y) return 0;
  const fx = flattenAllOf(ctx.base, x, 0);
  const fy = flattenAllOf(ctx.head, y, 0);
  const tx = typesOf(fx);
  const ty = typesOf(fy);
  if (tx && ty && ![...tx].some((t) => t !== 'null' && covers(ty, t))) return 0;
  const px = Object.keys(isObj(fx.properties) ? fx.properties : {});
  const py = new Set(Object.keys(isObj(fy.properties) ? fy.properties : {}));
  if (!px.length && !py.size) return 0.5;
  const shared = px.filter((k) => py.has(k)).length;
  return shared / (px.length + py.size - shared);
}

function diffVariantLists(
  ctx: DiffContext,
  ov: unknown[],
  nv: unknown[],
  kw: 'oneOf' | 'anyOf',
  o: Side,
  n: Side,
  loc: SchemaLocation,
  visited: Set<string>,
  depth: number,
  oWrapped: boolean,
  nWrapped: boolean,
) {
  const usedOld = new Set<number>();
  const usedNew = new Set<number>();
  const pairs: [number, number][] = [];
  const pair = (i: number, j: number) => {
    usedOld.add(i);
    usedNew.add(j);
    pairs.push([i, j]);
  };
  // 1. Same $ref on both sides: stable across reordering.
  ov.forEach((v, i) => {
    const r = refName(v);
    const j = r ? nv.findIndex((w, k) => !usedNew.has(k) && refName(w) === r) : -1;
    if (j >= 0) pair(i, j);
  });
  // 2. Otherwise pair the most similar remaining variants.
  const candidates: [number, number, number][] = [];
  ov.forEach((v, i) => {
    if (usedOld.has(i)) return;
    nv.forEach((w, j) => {
      if (usedNew.has(j)) return;
      const score = similarity(ctx, v, w) + (i === j ? 0.01 : 0); // tie-break on position
      if (score > 0.2) candidates.push([score, i, j]);
    });
  });
  candidates.sort((a, b) => b[0] - a[0]);
  for (const [, i, j] of candidates) if (!usedOld.has(i) && !usedNew.has(j)) pair(i, j);

  const req = loc.dir === 'request';
  const label = (v: unknown, i: number) => refName(v)?.split('/').pop() ?? `#${i}`;
  const oPtr = (i: number) => (oWrapped ? o.pointer : joinPointer(o.pointer, kw, i));
  const nPtr = (j: number) => (nWrapped ? n.pointer : joinPointer(n.pointer, kw, j));
  for (let i = 0; i < ov.length; i++) {
    if (usedOld.has(i)) continue;
    ctx.emit(req ? 'request-variant-removed' : 'response-variant-removed', `${at(loc)}: ${kw} variant ${label(ov[i], i)} was removed`, {
      operation: loc.operation,
      pointer: oPtr(i),
    });
  }
  for (let j = 0; j < nv.length; j++) {
    if (usedNew.has(j)) continue;
    ctx.emit(req ? 'request-variant-added' : 'response-variant-added', `${at(loc)}: ${kw} variant ${label(nv[j], j)} was added`, {
      operation: loc.operation,
      pointer: nPtr(j),
    });
  }
  for (const [i, j] of pairs) {
    const wrapped = oWrapped || nWrapped;
    const field = wrapped ? loc.field : `${loc.field}<${label(nv[j], j)}>`;
    walk(ctx, ov[i], nv[j], { ...loc, field, basePointer: oPtr(i), headPointer: nPtr(j) }, visited, depth + 1);
  }
}

// ---- helpers ---------------------------------------------------------------

/** Normalised set of JSON types a schema allows, or undefined when unconstrained. */
export function typesOf(s: Obj): Set<string> | undefined {
  let types: string[] | undefined;
  if (typeof s.type === 'string') types = [s.type];
  else if (Array.isArray(s.type)) types = s.type.map(String);
  if (!types) return undefined;
  const set = new Set(types);
  if (s.nullable === true) set.add('null'); // OpenAPI 3.0
  return set;
}

/** Does a type set accept values of type `t`? (`number` covers `integer`.) */
function covers(set: Set<string>, t: string): boolean {
  return set.has(t) || (t === 'integer' && set.has('number'));
}

function enumOf(s: Obj): unknown[] | undefined {
  if (Array.isArray(s.enum)) return s.enum;
  if ('const' in s) return [s.const];
  return undefined;
}

const key = (v: unknown) => JSON.stringify(v);
const fmtTypes = (s: Set<string>) => [...s].join(' | ');
const fmtVals = (vs: unknown[]) =>
  vs.length > 6 ? `${vs.slice(0, 6).map(key).join(', ')}, … (+${vs.length - 6})` : vs.map(key).join(', ');
const desc = (k: string, a: number | undefined, b: number | undefined) =>
  a === undefined ? `${k} ${b} added` : b === undefined ? `${k} ${a} removed` : `${k} ${a} → ${b}`;
