import { isMap, isScalar, isSeq, LineCounter, parseDocument, type Node } from 'yaml';
import { unescapePointer } from './ref.js';

/**
 * Build a function that maps JSON pointers to 1-based line numbers in YAML/JSON source.
 * Used for GitHub annotations and the playground's line highlighting.
 */
export function createLocator(text: string): (pointer: string) => number | undefined {
  const lc = new LineCounter();
  let doc: ReturnType<typeof parseDocument>;
  try {
    doc = parseDocument(text, { lineCounter: lc, keepSourceTokens: false });
  } catch {
    return () => undefined;
  }
  return (pointer: string) => {
    if (!pointer.startsWith('#/')) return undefined;
    const segs = pointer.slice(2).split('/').map((s) => decodeURIComponent(unescapePointer(s)));
    let node: unknown = doc.contents;
    let offset: number | undefined = (doc.contents as Node | null)?.range?.[0];
    for (const seg of segs) {
      if (isMap(node)) {
        const pair = node.items.find((p) => (isScalar(p.key) ? String(p.key.value) : String(p.key)) === seg);
        if (!pair) break;
        offset = (pair.key as Node | null)?.range?.[0] ?? offset;
        node = pair.value;
      } else if (isSeq(node)) {
        const item = node.items[Number(seg)] as Node | undefined;
        if (!item) break;
        offset = item.range?.[0] ?? offset;
        node = item;
      } else break;
    }
    return offset === undefined ? undefined : lc.linePos(offset).line;
  };
}
