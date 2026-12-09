import { parseSpec, SpecError } from './load.js';
import type { OpenAPIDocument } from './model.js';
import { escapePointer, getByPointer, isObj } from './ref.js';
import { parse as parseYaml } from 'yaml';

/** Reads the text behind an absolute URL (file:, http(s):, or anything the caller understands). */
export type Loader = (url: string) => Promise<string>;

const BUNDLE_KEY = 'x-specsentry-bundled';

/**
 * Inline external `$ref`s (`./schemas/pet.yaml#/Pet`, `https://…/common.json`) so the
 * diff engine only ever sees local refs. Each external target is hoisted once into
 * `#/x-specsentry-bundled/<stable-id>` and every reference to it is rewritten to a
 * local ref; this keeps recursive schemas finite and keeps ids identical between the
 * base and head documents, so the diff can pair them up.
 */
export async function bundle(root: OpenAPIDocument, rootUrl: string, load: Loader): Promise<OpenAPIDocument> {
  const files = new Map<string, unknown>([[rootUrl, root]]);
  const slots: Record<string, unknown> = {};
  const pending = new Map<string, Promise<void>>();

  const loadFile = async (url: string): Promise<unknown> => {
    if (!files.has(url)) {
      let text: string;
      try {
        text = await load(url);
      } catch (err) {
        throw new SpecError(`could not load $ref target ${url}: ${(err as Error).message}`);
      }
      files.set(url, parseYaml(text));
    }
    return files.get(url);
  };

  const slotId = (url: string, pointer: string) => {
    const rel = relativeTo(rootUrl, url);
    return `${rel}${pointer || '#'}`;
  };

  /** Returns a copy of `node` (which lives in file `url`) with all refs rewritten. */
  const rewrite = async (node: unknown, url: string): Promise<unknown> => {
    if (Array.isArray(node)) return Promise.all(node.map((n) => rewrite(n, url)));
    if (!isObj(node)) return node;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node)) {
      if (k === '$ref' && typeof v === 'string') {
        out.$ref = await rewriteRef(v, url);
      } else {
        out[k] = await rewrite(v, url);
      }
    }
    return out;
  };

  const rewriteRef = async (ref: string, fromUrl: string): Promise<string> => {
    const hash = ref.indexOf('#');
    const filePart = hash === -1 ? ref : ref.slice(0, hash);
    const pointer = hash === -1 ? '' : ref.slice(hash);
    const targetUrl = filePart ? new URL(filePart, fromUrl).href : fromUrl;
    if (targetUrl === rootUrl) return pointer || '#';
    const id = slotId(targetUrl, pointer);
    if (!pending.has(id)) {
      const job = (async () => {
        const fileDoc = await loadFile(targetUrl);
        const target = getByPointer(fileDoc, pointer || '#');
        if (target === undefined) throw new SpecError(`$ref target not found: ${filePart}${pointer}`);
        slots[id] = await rewrite(target, targetUrl);
      })();
      pending.set(id, job);
      slots[id] = null; // reserve before awaiting, so cycles terminate
      await job;
    }
    return `#/${BUNDLE_KEY}/${escapePointer(id)}`;
  };

  const rewritten = (await rewrite(root, rootUrl)) as OpenAPIDocument;
  await Promise.all(pending.values());
  if (Object.keys(slots).length) rewritten[BUNDLE_KEY] = slots;
  return rewritten;
}

function relativeTo(rootUrl: string, url: string): string {
  const root = new URL(rootUrl);
  const u = new URL(url);
  if (root.origin !== u.origin || root.protocol !== u.protocol) return url;
  const a = root.pathname.split('/').slice(0, -1);
  const b = u.pathname.split('/');
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  return [...Array(a.length - i).fill('..'), ...b.slice(i)].join('/');
}

/** Parse a document and bundle its external refs in one go. */
export async function loadAndBundle(text: string, url: string, load: Loader, label?: string): Promise<OpenAPIDocument> {
  const doc = parseSpec(text, label ?? url);
  return hasExternalRefs(doc) ? bundle(doc, url, load) : doc;
}

function hasExternalRefs(node: unknown): boolean {
  if (Array.isArray(node)) return node.some(hasExternalRefs);
  if (!isObj(node)) return false;
  if (typeof node.$ref === 'string' && !node.$ref.startsWith('#')) return true;
  return Object.values(node).some(hasExternalRefs);
}
