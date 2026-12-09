export type Json = unknown;
export type Obj = Record<string, unknown>;

export const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

export function escapePointer(segment: string): string {
  return segment.replace(/~/g, '~0').replace(/\//g, '~1');
}

export function unescapePointer(segment: string): string {
  return segment.replace(/~1/g, '/').replace(/~0/g, '~');
}

export function joinPointer(base: string, ...segments: (string | number)[]): string {
  return base + segments.map((s) => '/' + escapePointer(String(s))).join('');
}

/** Look up a JSON pointer like `#/components/schemas/Pet` inside `doc`. */
export function getByPointer(doc: Json, pointer: string): Json {
  const p = pointer.startsWith('#') ? pointer.slice(1) : pointer;
  if (p === '' || p === '/') return doc;
  let cur: Json = doc;
  for (const raw of p.split('/').slice(1)) {
    const seg = decodeURIComponent(unescapePointer(raw));
    if (Array.isArray(cur)) cur = cur[Number(seg)];
    else if (isObj(cur)) cur = cur[seg];
    else return undefined;
  }
  return cur;
}

export interface Resolved<T = Obj> {
  node: T | undefined;
  /** The last `$ref` that was followed, if any. Used for cycle detection and variant matching. */
  ref?: string;
}

/**
 * Follow local `$ref` chains (`#/...`). External refs must be bundled beforehand
 * (the CLI does this); an unresolvable ref resolves to `undefined`.
 */
export function deref(doc: Json, node: Json): Resolved {
  let cur = node;
  let ref: string | undefined;
  for (let hops = 0; hops < 64 && isObj(cur) && typeof cur.$ref === 'string'; hops++) {
    ref = cur.$ref;
    if (!ref.startsWith('#')) return { node: undefined, ref };
    const target = getByPointer(doc, ref);
    // OpenAPI 3.1 allows siblings next to $ref; merge them over the target.
    const { $ref: _ignored, ...siblings } = cur;
    cur = Object.keys(siblings).length && isObj(target) ? { ...target, ...siblings } : target;
  }
  return isObj(cur) ? { node: cur, ref } : { node: undefined, ref };
}
