import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { diffSpecs, format, formatGithub, formatMarkdown, formatText, parseSpec } from '../src/index.js';
import { createLocator } from '../src/locate.js';

const v1Text = readFileSync(new URL('../examples/petstore-v1.yaml', import.meta.url), 'utf8');
const v2Text = readFileSync(new URL('../examples/petstore-v2.yaml', import.meta.url), 'utf8');
const report = diffSpecs(parseSpec(v1Text), parseSpec(v2Text));
const empty = diffSpecs(parseSpec(v1Text), parseSpec(v1Text));

describe('example petstore diff', () => {
  it('matches the expected summary', () => {
    expect(report.summary).toEqual({ breaking: 14, warning: 5, info: 5, total: 24 });
  });
});

describe('text', () => {
  it('renders a grouped report', () => {
    expect(formatText(report, { baseLabel: 'v1', headLabel: 'v2' })).toMatchSnapshot();
  });
  it('hides lower severities and can colour', () => {
    const out = formatText(report, { minSeverity: 'breaking', color: true });
    expect(out).not.toContain('info    ');
    expect(out).toContain('\x1b[31m');
    expect(out).toContain('lower-severity change(s) hidden');
  });
  it('says when nothing changed', () => {
    expect(formatText(empty)).toContain('No changes detected');
  });
});

describe('markdown', () => {
  it('renders collapsible sections', () => {
    expect(formatMarkdown(report)).toMatchSnapshot();
  });
  it('handles empty reports', () => {
    expect(formatMarkdown(empty)).toContain('No API changes detected');
  });
});

describe('github', () => {
  it('emits workflow commands with escaped properties', () => {
    const out = formatGithub(report, { headFile: 'api/open,api.yaml' });
    expect(out).toContain('::error file=api/open%2Capi.yaml,title=operation-removed::');
    expect(out.trim().split('\n').at(-1)).toBe('specsentry: 14 breaking, 5 warning, 5 info');
  });
});

describe('json', () => {
  it('round-trips the report', () => {
    expect(JSON.parse(format(report, 'json'))).toEqual(JSON.parse(JSON.stringify(report)));
  });
});

describe('locator', () => {
  it('maps pointers to lines', () => {
    const locate = createLocator(v2Text);
    expect(locate('#/components/schemas/Pet/properties/name')).toBe(v2Text.split('\n').findIndex((l) => l.includes('name: { type: string, nullable: true }')) + 1);
    expect(locate('#/paths/~1pets~1{id}/get')).toBeGreaterThan(1);
    expect(locate('#/paths/~1nope')).toBeGreaterThan(0); // falls back to the deepest existing node
    expect(locate('not-a-pointer')).toBeUndefined();
  });
});
