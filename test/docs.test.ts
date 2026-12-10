import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const root = new URL('..', import.meta.url);

describe.runIf(existsSync(new URL('dist/index.js', root)))('docs', () => {
  it('docs/rules.md is up to date with the rule catalog (run npm run docs:rules)', async () => {
    // @ts-expect-error plain JS helper
    const { renderRulesDoc } = await import('../scripts/rules-doc.mjs');
    const onDisk = readFileSync(new URL('docs/rules.md', root), 'utf8').replace(/\r\n/g, '\n');
    expect(onDisk).toBe(await renderRulesDoc());
  });
});
