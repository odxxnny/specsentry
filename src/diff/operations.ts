import { deref, isObj, joinPointer, type Obj } from '../ref.js';
import type { DiffContext } from './context.js';
import { diffSchema } from './schema.js';

const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'] as const;

interface Operation {
  method: string;
  path: string;
  node: Obj;
  pathItem: Obj;
  pointer: string;
}

/** `/pets/{petId}` and `/pets/{id}` are the same route; key paths by shape. */
export function normalizePath(path: string): string {
  return path.replace(/\{[^}]+\}/g, '{}').replace(/\/+$/, '') || '/';
}

function collectOperations(doc: Obj): Map<string, Operation> {
  const out = new Map<string, Operation>();
  const paths = isObj(doc.paths) ? doc.paths : {};
  for (const [path, rawItem] of Object.entries(paths)) {
    const { node: item } = deref(doc, rawItem);
    if (!item) continue;
    for (const method of METHODS) {
      const op = item[method];
      if (!isObj(op)) continue;
      out.set(`${method} ${normalizePath(path)}`, {
        method,
        path,
        node: op,
        pathItem: item,
        pointer: joinPointer('#', 'paths', path, method),
      });
    }
  }
  return out;
}

const label = (op: Operation) => `${op.method.toUpperCase()} ${op.path}`;

export function diffOperations(ctx: DiffContext): void {
  const oldOps = collectOperations(ctx.base);
  const newOps = collectOperations(ctx.head);

  for (const [key, o] of oldOps) {
    const n = newOps.get(key);
    if (!n) {
      if (o.node.deprecated === true) {
        // Removing something that was announced as deprecated is still breaking, but say so.
        ctx.emit('operation-removed', `${label(o)} was removed (it was deprecated)`, {
          operation: label(o),
          pointer: o.pointer,
        });
      } else {
        ctx.emit('operation-removed', `${label(o)} was removed`, { operation: label(o), pointer: o.pointer });
      }
      continue;
    }
    diffOperation(ctx, o, n);
  }
  for (const [key, n] of newOps) {
    if (!oldOps.has(key)) ctx.emit('operation-added', `${label(n)} was added`, { operation: label(n), pointer: n.pointer });
  }
}

function diffOperation(ctx: DiffContext, o: Operation, n: Operation): void {
  const op = label(n);
  if (o.node.deprecated !== true && n.node.deprecated === true) {
    ctx.emit('operation-deprecated', `${op} was deprecated`, { operation: op, pointer: joinPointer(n.pointer, 'deprecated') });
  }
  if (typeof o.node.operationId === 'string' && typeof n.node.operationId === 'string' && o.node.operationId !== n.node.operationId) {
    ctx.emit('operation-id-changed', `${op} operationId changed from "${o.node.operationId}" to "${n.node.operationId}"`, {
      operation: op,
      pointer: joinPointer(n.pointer, 'operationId'),
      before: o.node.operationId,
      after: n.node.operationId,
    });
  }
  diffParameters(ctx, o, n, op);
  diffRequestBody(ctx, o, n, op);
  diffResponses(ctx, o, n, op);
  diffSecurity(ctx, o, n, op);
}

// ---- parameters ----------------------------------------------------------

interface Param {
  node: Obj;
  pointer: string;
}

function collectParams(doc: Obj, op: Operation): Map<string, Param> {
  const out = new Map<string, Param>();
  const add = (list: unknown, base: string) => {
    if (!Array.isArray(list)) return;
    list.forEach((raw, i) => {
      const { node, ref } = deref(doc, raw);
      if (!node || typeof node.name !== 'string' || typeof node.in !== 'string') return;
      // Header names are case-insensitive; path params are matched by position in the template.
      const name = node.in === 'header' ? node.name.toLowerCase() : node.name;
      out.set(`${node.in}:${name}`, { node, pointer: ref ?? joinPointer(base, 'parameters', i) });
    });
  };
  add(op.pathItem.parameters, op.pointer.replace(/\/[^/]+$/, ''));
  add(op.node.parameters, op.pointer); // operation-level overrides path-level
  return out;
}

/** Map path parameter names by their position, so renaming `{id}` → `{petId}` is not a change. */
function pathParamOrder(path: string): string[] {
  return [...path.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]!);
}

function diffParameters(ctx: DiffContext, o: Operation, n: Operation, op: string): void {
  const op1 = collectParams(ctx.base, o);
  const np = collectParams(ctx.head, n);
  const oOrder = pathParamOrder(o.path);
  const nOrder = pathParamOrder(n.path);
  const rename = new Map<string, string>(); // old key -> new key
  oOrder.forEach((name, i) => {
    const newName = nOrder[i];
    if (newName && newName !== name) rename.set(`path:${name}`, `path:${newName}`);
  });

  const seen = new Set<string>();
  for (const [oKey, oparam] of op1) {
    const nKey = rename.get(oKey) ?? oKey;
    const nparam = np.get(nKey);
    const pname = `${oparam.node.in} parameter \`${oparam.node.name}\``;
    if (!nparam) {
      if (oparam.node.in === 'path') continue; // path shape is the operation key, cannot really vanish
      ctx.emit('request-parameter-removed', `${op}: ${pname} was removed`, { operation: op, pointer: oparam.pointer });
      continue;
    }
    seen.add(nKey);
    const wasReq = oparam.node.required === true;
    const isReq = nparam.node.required === true;
    if (!wasReq && isReq) {
      ctx.emit('request-parameter-became-required', `${op}: ${pname} became required`, { operation: op, pointer: nparam.pointer });
    } else if (wasReq && !isReq) {
      ctx.emit('request-parameter-became-optional', `${op}: ${pname} became optional`, { operation: op, pointer: nparam.pointer });
    }
    diffSchema(ctx, paramSchema(oparam.node), paramSchema(nparam.node), {
      dir: 'request',
      operation: op,
      where: `${op}: ${pname}`,
      field: '',
      basePointer: joinPointer(oparam.pointer, 'schema'),
      headPointer: joinPointer(nparam.pointer, 'schema'),
    });
  }
  for (const [nKey, nparam] of np) {
    if (seen.has(nKey) || op1.has(nKey)) continue;
    if (nparam.node.in === 'path') continue;
    const pname = `${nparam.node.in} parameter \`${nparam.node.name}\``;
    if (nparam.node.required === true) {
      ctx.emit('request-parameter-required-added', `${op}: required ${pname} was added`, { operation: op, pointer: nparam.pointer });
    } else {
      ctx.emit('request-parameter-optional-added', `${op}: optional ${pname} was added`, { operation: op, pointer: nparam.pointer });
    }
  }
}

function paramSchema(p: Obj): unknown {
  if (p.schema !== undefined) return p.schema;
  // `content`-style parameters carry exactly one media type.
  if (isObj(p.content)) {
    const first = Object.values(p.content)[0];
    if (isObj(first)) return first.schema;
  }
  return undefined;
}

// ---- request body --------------------------------------------------------

function diffRequestBody(ctx: DiffContext, o: Operation, n: Operation, op: string): void {
  const ob = deref(ctx.base, o.node.requestBody);
  const nb = deref(ctx.head, n.node.requestBody);
  const nPtr = nb.ref ?? joinPointer(n.pointer, 'requestBody');
  const oPtr = ob.ref ?? joinPointer(o.pointer, 'requestBody');
  if (!ob.node && !nb.node) return;
  if (!ob.node && nb.node) {
    const required = nb.node.required === true;
    ctx.emit(
      required ? 'request-body-required-added' : 'request-body-optional-added',
      `${op}: ${required ? 'required' : 'optional'} request body was added`,
      { operation: op, pointer: nPtr },
    );
    return;
  }
  if (ob.node && !nb.node) {
    ctx.emit('request-body-removed', `${op}: request body was removed`, { operation: op, pointer: oPtr });
    return;
  }
  const oBody = ob.node!;
  const nBody = nb.node!;
  if (oBody.required !== true && nBody.required === true) {
    ctx.emit('request-body-became-required', `${op}: request body became required`, { operation: op, pointer: nPtr });
  }
  diffContent(ctx, oBody.content, nBody.content, {
    dir: 'request',
    op,
    whereFor: (mt) => `${op}: request body (${mt})`,
    oPtr: joinPointer(oPtr, 'content'),
    nPtr: joinPointer(nPtr, 'content'),
  });
}

function diffContent(
  ctx: DiffContext,
  oc: unknown,
  nc: unknown,
  opts: { dir: 'request' | 'response'; op: string; whereFor: (mt: string) => string; oPtr: string; nPtr: string },
): void {
  const oContent = isObj(oc) ? oc : {};
  const nContent = isObj(nc) ? nc : {};
  const req = opts.dir === 'request';
  for (const mt of Object.keys(oContent)) {
    if (!(mt in nContent)) {
      ctx.emit(req ? 'request-media-type-removed' : 'response-media-type-removed', `${opts.whereFor(mt)} was removed`, {
        operation: opts.op,
        pointer: joinPointer(opts.oPtr, mt),
      });
      continue;
    }
    const om = oContent[mt];
    const nm = nContent[mt];
    if (!isObj(om) || !isObj(nm)) continue;
    diffSchema(ctx, om.schema, nm.schema, {
      dir: opts.dir,
      operation: opts.op,
      where: opts.whereFor(mt),
      field: '',
      basePointer: joinPointer(opts.oPtr, mt, 'schema'),
      headPointer: joinPointer(opts.nPtr, mt, 'schema'),
    });
  }
  for (const mt of Object.keys(nContent)) {
    if (mt in oContent) continue;
    ctx.emit(req ? 'request-media-type-added' : 'response-media-type-added', `${opts.whereFor(mt)} was added`, {
      operation: opts.op,
      pointer: joinPointer(opts.nPtr, mt),
    });
  }
}

// ---- responses -----------------------------------------------------------

const isSuccess = (status: string) => /^[23]/.test(status);

function diffResponses(ctx: DiffContext, o: Operation, n: Operation, op: string): void {
  const or = isObj(o.node.responses) ? o.node.responses : {};
  const nr = isObj(n.node.responses) ? n.node.responses : {};
  const oBase = joinPointer(o.pointer, 'responses');
  const nBase = joinPointer(n.pointer, 'responses');
  for (const status of Object.keys(or)) {
    if (!(status in nr)) {
      // A removed status is only harmful if the 'default' response doesn't still cover it.
      if (isSuccess(status)) {
        ctx.emit('response-success-status-removed', `${op}: response ${status} was removed`, {
          operation: op,
          pointer: joinPointer(oBase, status),
        });
      } else if (!('default' in nr)) {
        ctx.emit('response-status-removed', `${op}: response ${status} was removed`, {
          operation: op,
          pointer: joinPointer(oBase, status),
        });
      }
      continue;
    }
    const ro = deref(ctx.base, or[status]);
    const rn = deref(ctx.head, nr[status]);
    if (!ro.node || !rn.node) continue;
    const oPtr = ro.ref ?? joinPointer(oBase, status);
    const nPtr = rn.ref ?? joinPointer(nBase, status);
    diffContent(ctx, ro.node.content, rn.node.content, {
      dir: 'response',
      op,
      whereFor: (mt) => `${op}: response ${status} (${mt})`,
      oPtr: joinPointer(oPtr, 'content'),
      nPtr: joinPointer(nPtr, 'content'),
    });
    const oh = isObj(ro.node.headers) ? ro.node.headers : {};
    const nh = isObj(rn.node.headers) ? rn.node.headers : {};
    const nhLower = new Set(Object.keys(nh).map((h) => h.toLowerCase()));
    for (const h of Object.keys(oh)) {
      if (!nhLower.has(h.toLowerCase())) {
        ctx.emit('response-header-removed', `${op}: response ${status} header \`${h}\` was removed`, {
          operation: op,
          pointer: joinPointer(oPtr, 'headers', h),
        });
      }
    }
  }
  for (const status of Object.keys(nr)) {
    if (status in or) continue;
    ctx.emit('response-status-added', `${op}: response ${status} was added`, { operation: op, pointer: joinPointer(nBase, status) });
  }
}

// ---- security ------------------------------------------------------------

type Requirement = Map<string, Set<string>>;

function effectiveSecurity(doc: Obj, op: Operation): Requirement[] {
  const raw = Array.isArray(op.node.security) ? op.node.security : Array.isArray(doc.security) ? doc.security : [];
  return raw.filter(isObj).map(
    (req) => new Map(Object.entries(req).map(([k, v]) => [k, new Set(Array.isArray(v) ? v.map(String) : [])])),
  );
}

const isAnonymous = (reqs: Requirement[]) => reqs.length === 0 || reqs.some((r) => r.size === 0);
const reqKey = (r: Requirement) => [...r.keys()].sort().join('+');

function diffSecurity(ctx: DiffContext, o: Operation, n: Operation, op: string): void {
  const os = effectiveSecurity(ctx.base, o);
  const ns = effectiveSecurity(ctx.head, n);
  const pointer = joinPointer(n.pointer, 'security');
  if (isAnonymous(os) && !isAnonymous(ns)) {
    ctx.emit('security-requirement-added', `${op} now requires authentication (${ns.map(reqKey).join(' or ')})`, {
      operation: op,
      pointer,
    });
    return;
  }
  if (!isAnonymous(os) && isAnonymous(ns)) {
    ctx.emit('security-requirement-removed', `${op} no longer requires authentication`, { operation: op, pointer });
    return;
  }
  if (isAnonymous(os)) return;
  const oKeys = new Set(os.map(reqKey));
  const nKeys = new Set(ns.map(reqKey));
  const lost = [...oKeys].filter((k) => !nKeys.has(k));
  if (lost.length) {
    ctx.emit('security-requirement-changed', `${op} no longer accepts ${lost.join(', ')}; it accepts ${[...nKeys].join(' or ')}`, {
      operation: op,
      pointer,
    });
  }
  // Scopes: for requirement alternatives that exist on both sides, any newly required scope breaks callers.
  for (const nr of ns) {
    const match = os.find((x) => reqKey(x) === reqKey(nr));
    if (!match) continue;
    for (const [scheme, scopes] of nr) {
      const before = match.get(scheme) ?? new Set();
      const added = [...scopes].filter((s) => !before.has(s));
      if (added.length) {
        ctx.emit('security-scope-added', `${op} now requires ${scheme} scope${added.length > 1 ? 's' : ''} ${added.join(', ')}`, {
          operation: op,
          pointer,
          after: added,
        });
      }
    }
  }
}
