import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { bundle, loadAndBundle } from '../src/bundle.js';
import { diffSpecs } from '../src/index.js';

const fixture = (p: string) => new URL(`./fixtures/${p}`, import.meta.url).href;
const fileLoader = (url: string) => readFile(fileURLToPath(url), 'utf8');

async function load(p: string) {
  const url = fixture(p);
  return loadAndBundle(await fileLoader(url), url, fileLoader);
}

describe('bundle', () => {
  it('inlines external refs, including recursive ones, as stable local refs', async () => {
    const doc = await load('multi-v1/openapi.yaml');
    const bundled = doc['x-specsentry-bundled'] as Record<string, unknown>;
    expect(Object.keys(bundled).sort()).toEqual(['schemas/common.yaml#/Height', 'schemas/tree.yaml#/Tree']);
    expect(JSON.stringify(bundled)).not.toMatch(/"\$ref":"(?!#)/);
  });

  it('lets the diff see changes inside external files', async () => {
    const report = diffSpecs(await load('multi-v1/openapi.yaml'), await load('multi-v2/openapi.yaml'));
    expect(report.changes.map((c) => c.rule)).toEqual(['response-type-widened']);
    expect(report.changes[0]!.message).toContain('`height`');
    expect(report.changes[0]!.message).toContain('became nullable');
  });

  it('leaves documents without external refs untouched', async () => {
    const text = 'openapi: 3.0.0\ninfo: {title: t, version: "1"}\npaths: {}\n';
    const doc = await loadAndBundle(text, pathToFileURL('/x.yaml').href, () => Promise.reject(new Error('no')));
    expect(doc['x-specsentry-bundled']).toBeUndefined();
  });

  it('reports missing files and targets clearly', async () => {
    const root = { openapi: '3.0.0', paths: { '/a': { $ref: 'missing.yaml' } } };
    await expect(bundle(root, 'file:///r/root.yaml', () => Promise.reject(new Error('ENOENT')))).rejects.toThrow(/could not load \$ref target/);
    const root2 = { openapi: '3.0.0', paths: { '/a': { $ref: 'other.yaml#/nope' } } };
    await expect(bundle(root2, 'file:///r/root.yaml', async () => 'a: 1')).rejects.toThrow(/target not found/);
  });

  it('resolves refs relative to http URLs', async () => {
    const seen: string[] = [];
    const root = { openapi: '3.0.0', paths: { '/a': { $ref: 'paths/a.yaml' } } };
    await bundle(root, 'https://example.com/api/openapi.yaml', async (u) => {
      seen.push(u);
      return 'get: { responses: {} }';
    });
    expect(seen).toEqual(['https://example.com/api/paths/a.yaml']);
  });
});
