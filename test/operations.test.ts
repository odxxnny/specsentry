import { describe, expect, it } from 'vitest';
import { diff, rules, spec } from './helpers.js';

const ok = { '200': { description: 'ok' } };
const op = (extra: Record<string, unknown> = {}) => ({ responses: ok, ...extra });

describe('operations', () => {
  it('detects removed and added operations', () => {
    const a = spec({ '/a': { get: op(), post: op() } });
    const b = spec({ '/a': { get: op() }, '/b': { get: op() } });
    expect(rules(diff(a, b))).toEqual(['operation-added', 'operation-removed']);
  });

  it('treats renamed path parameters as the same route', () => {
    const p = (name: string) => [{ name, in: 'path', required: true, schema: { type: 'string' } }];
    const a = spec({ '/pets/{petId}': { get: op({ parameters: p('petId') }) } });
    const b = spec({ '/pets/{id}': { get: op({ parameters: p('id') }) } });
    expect(diff(a, b)).toEqual([]);
  });

  it('notes deprecation and operationId changes', () => {
    const a = spec({ '/a': { get: op({ operationId: 'one' }) } });
    const b = spec({ '/a': { get: op({ operationId: 'two', deprecated: true }) } });
    expect(rules(diff(a, b))).toEqual(['operation-deprecated', 'operation-id-changed']);
  });

  it('mentions deprecation when a deprecated operation is removed', () => {
    const changes = diff(spec({ '/a': { get: op({ deprecated: true }) } }), spec({}));
    expect(changes[0]!.message).toContain('deprecated');
  });

  it('resolves $ref path items', () => {
    const a = spec({ '/a': { $ref: '#/components/pathItems/A' } }, { pathItems: { A: { get: op() } } });
    expect(rules(diff(a, spec({})))).toEqual(['operation-removed']);
  });
});

describe('parameters', () => {
  const q = (name: string, extra: Record<string, unknown> = {}) => ({ name, in: 'query', schema: { type: 'string' }, ...extra });
  const withParams = (params: unknown[], pathParams: unknown[] = []) =>
    spec({ '/a': { parameters: pathParams, get: op({ parameters: params }) } });

  it('classifies added parameters by requiredness', () => {
    expect(rules(diff(withParams([]), withParams([q('x', { required: true })])))).toEqual(['request-parameter-required-added']);
    expect(rules(diff(withParams([]), withParams([q('x')])))).toEqual(['request-parameter-optional-added']);
  });

  it('detects requiredness changes and removal', () => {
    expect(rules(diff(withParams([q('x')]), withParams([q('x', { required: true })])))).toEqual(['request-parameter-became-required']);
    expect(rules(diff(withParams([q('x', { required: true })]), withParams([q('x')])))).toEqual(['request-parameter-became-optional']);
    expect(rules(diff(withParams([q('x')]), withParams([])))).toEqual(['request-parameter-removed']);
  });

  it('merges path-level parameters and matches headers case-insensitively', () => {
    const h = (name: string) => ({ name, in: 'header', schema: { type: 'string' } });
    expect(diff(withParams([], [h('X-Trace')]), withParams([h('x-trace')]))).toEqual([]);
  });

  it('diffs parameter schemas in the request direction', () => {
    const a = withParams([q('x', { schema: { type: 'string', enum: ['a', 'b'] } })]);
    const b = withParams([q('x', { schema: { type: 'string', enum: ['a'] } })]);
    const changes = diff(a, b);
    expect(rules(changes)).toEqual(['request-enum-value-removed']);
    expect(changes[0]!.message).toContain('query parameter `x`');
  });

  it('supports content-style parameters and $ref parameters', () => {
    const a = spec({ '/a': { get: op({ parameters: [{ $ref: '#/components/parameters/F' }] }) } }, {
      parameters: { F: { name: 'f', in: 'query', content: { 'application/json': { schema: { type: 'object' } } } } },
    });
    const b = spec({ '/a': { get: op({ parameters: [{ $ref: '#/components/parameters/F' }] }) } }, {
      parameters: { F: { name: 'f', in: 'query', content: { 'application/json': { schema: { type: 'string' } } } } },
    });
    const changes = diff(a, b);
    expect(rules(changes)).toEqual(['type-changed']);
  });
});

describe('request bodies', () => {
  const body = (required: boolean, content: Record<string, unknown> = { 'application/json': { schema: { type: 'object' } } }) => ({
    required,
    content,
  });
  const withBody = (b?: unknown) => spec({ '/a': { post: op(b ? { requestBody: b } : {}) } });

  it('classifies added bodies', () => {
    expect(rules(diff(withBody(), withBody(body(true))))).toEqual(['request-body-required-added']);
    expect(rules(diff(withBody(), withBody(body(false))))).toEqual(['request-body-optional-added']);
  });

  it('detects body becoming required and removal', () => {
    expect(rules(diff(withBody(body(false)), withBody(body(true))))).toEqual(['request-body-became-required']);
    expect(rules(diff(withBody(body(true)), withBody()))).toEqual(['request-body-removed']);
  });

  it('detects media type changes', () => {
    const json = { 'application/json': { schema: { type: 'object' } } };
    const xml = { 'application/xml': { schema: { type: 'object' } } };
    expect(rules(diff(withBody(body(true, json)), withBody(body(true, xml))))).toEqual(['request-media-type-added', 'request-media-type-removed']);
  });
});

describe('responses', () => {
  const withResponses = (responses: Record<string, unknown>) => spec({ '/a': { get: { responses } } });

  it('flags removed success responses as breaking, others as warnings', () => {
    expect(rules(diff(withResponses({ '200': {}, '201': {} }), withResponses({ '200': {} })))).toEqual(['response-success-status-removed']);
    expect(rules(diff(withResponses({ '200': {}, '404': {} }), withResponses({ '200': {} })))).toEqual(['response-status-removed']);
  });

  it('does not flag removed error codes still covered by default', () => {
    expect(diff(withResponses({ '200': {}, '404': {}, default: {} }), withResponses({ '200': {}, default: {} }))).toEqual([]);
  });

  it('notes added statuses, media types and removed headers', () => {
    const a = withResponses({ '200': { headers: { 'X-Rate': {} }, content: { 'application/json': {} } } });
    const b = withResponses({ '200': { content: { 'application/json': {}, 'text/csv': {} } }, '429': {} });
    expect(rules(diff(a, b))).toEqual(['response-header-removed', 'response-media-type-added', 'response-status-added']);
    expect(rules(diff(b, withResponses({ '200': { content: { 'text/csv': {} } }, '429': {} })))).toEqual(['response-media-type-removed']);
  });

  it('resolves $ref responses', () => {
    const r = (props: Record<string, unknown>) => ({
      R: { description: 'x', content: { 'application/json': { schema: { type: 'object', properties: props } } } },
    });
    const a = spec({ '/a': { get: { responses: { '200': { $ref: '#/components/responses/R' } } } } }, { responses: r({ a: {}, b: {} }) });
    const b = spec({ '/a': { get: { responses: { '200': { $ref: '#/components/responses/R' } } } } }, { responses: r({ a: {} }) });
    expect(rules(diff(a, b))).toEqual(['response-property-removed']);
  });
});

describe('security', () => {
  const s = (security: unknown, global?: unknown) =>
    spec({ '/a': { get: op(security === undefined ? {} : { security }) } }, {}, global === undefined ? {} : { security: global });

  it('flags auth becoming required', () => {
    expect(rules(diff(s(undefined), s(undefined, [{ key: [] }])))).toEqual(['security-requirement-added']);
    expect(rules(diff(s([]), s([{ key: [] }])))).toEqual(['security-requirement-added']);
  });

  it('treats an empty requirement object as anonymous access', () => {
    expect(diff(s([{}]), s([{ key: [] }, {}]))).toEqual([]);
  });

  it('notes auth removal and scheme changes', () => {
    expect(rules(diff(s([{ key: [] }]), s([])))).toEqual(['security-requirement-removed']);
    expect(rules(diff(s([{ key: [] }, { oauth: [] }]), s([{ oauth: [] }])))).toEqual(['security-requirement-changed']);
  });

  it('flags newly required OAuth scopes', () => {
    const changes = diff(s([{ oauth: ['read'] }]), s([{ oauth: ['read', 'write'] }]));
    expect(rules(changes)).toEqual(['security-scope-added']);
    expect(changes[0]!.message).toContain('write');
  });

  it('uses operation-level security over global', () => {
    expect(diff(s([], [{ key: [] }]), s([], [{ other: [] }]))).toEqual([]);
  });
});
