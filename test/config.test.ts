import { describe, expect, it } from 'vitest';
import { applyConfig, diffSpecs, globToRegExp, hasFailures, parseConfig } from '../src/index.js';
import type { Change } from '../src/index.js';
import { spec } from './helpers.js';

const change = (rule: string, operation?: string): Change => ({
  rule,
  severity: 'breaking',
  message: 'm',
  pointer: '#',
  ...(operation ? { operation } : {}),
});

describe('parseConfig', () => {
  it('accepts a full config', () => {
    const cfg = parseConfig(`
failOn: warning
rules:
  response-enum-value-added: info
  operation-id-changed: off
ignore:
  - rule: operation-removed
    operation: "DELETE /legacy/**"
    reason: legacy endpoints are being sunset
`);
    expect(cfg.failOn).toBe('warning');
    expect(cfg.ignore).toHaveLength(1);
  });

  it('accepts an empty file', () => {
    expect(parseConfig('')).toEqual({});
    expect(parseConfig('# nothing here\n')).toEqual({});
  });

  it.each([
    ['bogus: 1', /unknown config key/],
    ['failOn: sometimes', /failOn must be/],
    ['rules:\n  not-a-rule: info', /unknown rule/],
    ['rules:\n  operation-removed: fatal', /severity must be/],
    ['ignore: nope', /must be a list/],
    ['ignore:\n  - reason: x', /needs at least/],
    ['ignore:\n  - rule: nope', /unknown rule/],
    ['- a list', /must be a mapping/],
  ])('rejects %j', (text, err) => {
    expect(() => parseConfig(text)).toThrow(err);
  });
});

describe('globToRegExp', () => {
  it('matches single and multi segment wildcards', () => {
    expect(globToRegExp('GET /a/*').test('GET /a/b')).toBe(true);
    expect(globToRegExp('GET /a/*').test('GET /a/b/c')).toBe(false);
    expect(globToRegExp('* /a/**').test('POST /a/b/c')).toBe(true);
    expect(globToRegExp('get /a/{id}').test('GET /a/{id}')).toBe(true);
  });
});

describe('applyConfig', () => {
  it('re-grades, disables and ignores', () => {
    const changes = [change('operation-removed', 'DELETE /legacy/x'), change('operation-id-changed', 'GET /a'), change('response-enum-value-added', 'GET /a')];
    const out = applyConfig(changes, {
      rules: { 'operation-id-changed': 'off', 'response-enum-value-added': 'info' },
      ignore: [{ rule: 'operation-removed', operation: 'DELETE /legacy/**' }],
    });
    expect(out.changes.map((c) => [c.rule, c.severity])).toEqual([['response-enum-value-added', 'info']]);
    expect(out.ignored.map((c) => c.rule)).toEqual(['operation-removed']);
  });

  it('operation-only ignores do not match document-level changes', () => {
    expect(applyConfig([change('x')], { ignore: [{ operation: '**' }] }).ignored).toEqual([]);
  });
});

describe('hasFailures', () => {
  const a = spec({ '/a': { get: { responses: {} } } });
  const removed = diffSpecs(a, spec({}));
  const added = diffSpecs(spec({}), a);
  it('respects the threshold', () => {
    expect(hasFailures(removed)).toBe(true);
    expect(hasFailures(removed, 'never')).toBe(false);
    expect(hasFailures(added)).toBe(false);
    expect(hasFailures(added, 'info')).toBe(true);
    expect(hasFailures(added, 'warning')).toBe(false);
  });
});
