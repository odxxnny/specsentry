import { describe, expect, it } from 'vitest';
import { bodySpec, diff, respSpec, rules } from './helpers.js';

const obj = (properties: Record<string, unknown>, required: string[] = [], extra = {}) => ({
  type: 'object',
  properties,
  required,
  ...extra,
});
const str = { type: 'string' };

describe('request schemas', () => {
  it('flags a new required property as breaking, optional as info', () => {
    const a = bodySpec(obj({ a: str }));
    expect(rules(diff(a, bodySpec(obj({ a: str, b: str }, ['b']))))).toEqual(['request-property-required-added']);
    expect(rules(diff(a, bodySpec(obj({ a: str, b: str }))))).toEqual(['request-property-optional-added']);
  });

  it('flags optional -> required as breaking and the reverse as info', () => {
    expect(rules(diff(bodySpec(obj({ a: str })), bodySpec(obj({ a: str }, ['a']))))).toEqual(['request-property-became-required']);
    expect(rules(diff(bodySpec(obj({ a: str }, ['a'])), bodySpec(obj({ a: str }))))).toEqual(['request-property-became-optional']);
  });

  it('warns when a request property is removed', () => {
    expect(rules(diff(bodySpec(obj({ a: str, b: str })), bodySpec(obj({ a: str }))))).toEqual(['request-property-removed']);
  });

  it('ignores readOnly properties in requests', () => {
    const a = bodySpec(obj({ id: { type: 'string', readOnly: true } }));
    const b = bodySpec(obj({ id: { type: 'string', readOnly: true } }, ['id']));
    expect(diff(a, b)).toEqual([]);
    expect(diff(bodySpec(obj({})), bodySpec(obj({ id: { type: 'string', readOnly: true } }, ['id'])))).toEqual([]);
  });

  it('treats a request property becoming readOnly as removed', () => {
    const a = bodySpec(obj({ id: str }));
    const b = bodySpec(obj({ id: { type: 'string', readOnly: true } }));
    expect(rules(diff(a, b))).toEqual(['request-property-removed']);
  });

  it('detects type narrowing and widening', () => {
    expect(rules(diff(bodySpec({ type: ['string', 'integer'] }), bodySpec({ type: 'string' })))).toEqual(['request-type-narrowed']);
    expect(rules(diff(bodySpec({ type: 'integer' }), bodySpec({ type: 'number' })))).toEqual(['request-type-widened']);
    expect(rules(diff(bodySpec({ type: 'number' }), bodySpec({ type: 'integer' })))).toEqual(['request-type-narrowed']);
  });

  it('reports incompatible types once and stops descending', () => {
    const a = bodySpec(obj({ a: str }, ['a']));
    const changes = diff(a, bodySpec({ type: 'string' }));
    expect(rules(changes)).toEqual(['type-changed']);
    expect(changes[0]!.message).toContain('from object to string');
  });

  it('detects enum changes', () => {
    const a = bodySpec({ type: 'string', enum: ['a', 'b'] });
    expect(rules(diff(a, bodySpec({ type: 'string', enum: ['a'] })))).toEqual(['request-enum-value-removed']);
    expect(rules(diff(a, bodySpec({ type: 'string', enum: ['a', 'b', 'c'] })))).toEqual(['request-enum-value-added']);
    expect(rules(diff(bodySpec(str), bodySpec({ type: 'string', enum: ['x'] })))).toEqual(['request-enum-value-removed']);
    expect(rules(diff(bodySpec(str), bodySpec({ type: 'string', const: 'x' })))).toEqual(['request-enum-value-removed']);
  });

  it('detects tightened and loosened constraints', () => {
    const a = bodySpec({ type: 'string', maxLength: 10, minLength: 1 });
    expect(rules(diff(a, bodySpec({ type: 'string', maxLength: 5, minLength: 1 })))).toEqual(['request-constraint-tightened']);
    expect(rules(diff(a, bodySpec({ type: 'string', maxLength: 20 })))).toEqual(['request-constraint-loosened']);
    expect(rules(diff(bodySpec(str), bodySpec({ type: 'string', pattern: '^a' })))).toEqual(['request-constraint-tightened']);
    expect(rules(diff(bodySpec({ type: 'array', items: str }), bodySpec({ type: 'array', items: str, uniqueItems: true })))).toEqual([
      'request-constraint-tightened',
    ]);
    expect(rules(diff(bodySpec({ type: 'integer', minimum: 0 }), bodySpec({ type: 'integer', minimum: 1 })))).toEqual([
      'request-constraint-tightened',
    ]);
  });

  it('detects additionalProperties being disallowed', () => {
    expect(rules(diff(bodySpec(obj({})), bodySpec(obj({}, [], { additionalProperties: false }))))).toEqual([
      'request-additional-properties-disallowed',
    ]);
  });

  it('recurses into nested objects, arrays and additionalProperties', () => {
    const a = bodySpec(obj({ list: { type: 'array', items: obj({ x: str }) }, map: { type: 'object', additionalProperties: str } }));
    const b = bodySpec(
      obj({ list: { type: 'array', items: obj({ x: str, y: str }, ['y']) }, map: { type: 'object', additionalProperties: { type: 'integer' } } }),
    );
    const changes = diff(a, b);
    expect(rules(changes)).toEqual(['request-property-required-added', 'type-changed']);
    expect(changes.map((c) => c.message).join('\n')).toContain('`list[].y`');
    expect(changes.map((c) => c.message).join('\n')).toContain('`map{*}`');
  });

  it('flattens allOf so composition diffs like an inline schema', () => {
    const comps = { Base: obj({ id: str }, ['id']) };
    const a = bodySpec({ allOf: [{ $ref: '#/components/schemas/Base' }, obj({ name: str })] }, undefined, comps);
    const b = bodySpec(obj({ id: str, name: str }, ['id']), undefined, comps);
    expect(diff(a, b)).toEqual([]);
  });

  it('matches oneOf variants by $ref and reports removed ones', () => {
    const comps = { Cat: obj({ meow: str }), Dog: obj({ bark: str }) };
    const a = bodySpec({ oneOf: [{ $ref: '#/components/schemas/Cat' }, { $ref: '#/components/schemas/Dog' }] }, undefined, comps);
    const b = bodySpec({ oneOf: [{ $ref: '#/components/schemas/Dog' }] }, undefined, comps);
    const changes = diff(a, b);
    expect(rules(changes)).toEqual(['request-variant-removed']);
    expect(changes[0]!.message).toContain('Cat');
    expect(rules(diff(b, a))).toEqual(['request-variant-added']);
  });

  it('pairs inline variants by position and recurses', () => {
    const a = bodySpec({ anyOf: [str, obj({ a: str })] });
    const b = bodySpec({ anyOf: [str, obj({ a: str }, ['a'])] });
    expect(rules(diff(a, b))).toEqual(['request-property-became-required']);
  });

  it('terminates on recursive schemas', () => {
    const comps = { Node: obj({ value: str, children: { type: 'array', items: { $ref: '#/components/schemas/Node' } } }) };
    const comps2 = { Node: obj({ value: str, extra: str, children: { type: 'array', items: { $ref: '#/components/schemas/Node' } } }, ['extra']) };
    const changes = diff(bodySpec({ $ref: '#/components/schemas/Node' }, undefined, comps), bodySpec({ $ref: '#/components/schemas/Node' }, undefined, comps2));
    expect(rules(changes)).toEqual(['request-property-required-added']);
  });

  it('reports format changes', () => {
    expect(rules(diff(bodySpec({ type: 'string', format: 'date' }), bodySpec({ type: 'string', format: 'date-time' })))).toEqual([
      'format-changed',
    ]);
  });
});

describe('response schemas', () => {
  it('flags removed properties as breaking and added as info', () => {
    expect(rules(diff(respSpec(obj({ a: str, b: str })), respSpec(obj({ a: str }))))).toEqual(['response-property-removed']);
    expect(rules(diff(respSpec(obj({ a: str })), respSpec(obj({ a: str, b: str }))))).toEqual(['response-property-added']);
  });

  it('flags required -> optional as breaking', () => {
    expect(rules(diff(respSpec(obj({ a: str }, ['a'])), respSpec(obj({ a: str }))))).toEqual(['response-property-became-optional']);
    expect(rules(diff(respSpec(obj({ a: str })), respSpec(obj({ a: str }, ['a']))))).toEqual(['response-property-became-required']);
  });

  it('flags becoming nullable as breaking (3.0 nullable and 3.1 type arrays)', () => {
    const changes = diff(respSpec(obj({ a: str })), respSpec(obj({ a: { type: 'string', nullable: true } })));
    expect(rules(changes)).toEqual(['response-type-widened']);
    expect(changes[0]!.message).toContain('became nullable');
    expect(rules(diff(respSpec(obj({ a: str })), respSpec(obj({ a: { type: ['string', 'null'] } }))))).toEqual(['response-type-widened']);
    expect(diff(respSpec(obj({ a: { type: ['string', 'null'] } })), respSpec(obj({ a: { type: 'string' } })))[0]!.message).toContain(
      'no longer nullable',
    );
  });

  it('warns on new response enum values', () => {
    const a = respSpec({ type: 'string', enum: ['a'] });
    expect(rules(diff(a, respSpec({ type: 'string', enum: ['a', 'b'] })))).toEqual(['response-enum-value-added']);
    expect(rules(diff(a, respSpec(str)))).toEqual(['response-enum-value-added']);
    expect(rules(diff(respSpec({ type: 'string', enum: ['a', 'b'] }), a))).toEqual(['response-enum-value-removed']);
  });

  it('warns when response constraints loosen', () => {
    expect(rules(diff(respSpec({ type: 'string', maxLength: 5 }), respSpec({ type: 'string', maxLength: 10 })))).toEqual([
      'response-constraint-loosened',
    ]);
  });

  it('treats a schema that became a oneOf as a union containing the old schema', () => {
    const comps = { User: obj({ id: str, login: str }, ['id']), Bot: obj({ id: str, app: str }) };
    const changes = diff(
      respSpec({ $ref: '#/components/schemas/User' }, comps),
      respSpec({ oneOf: [{ $ref: '#/components/schemas/User' }, { $ref: '#/components/schemas/Bot' }] }, comps),
    );
    expect(rules(changes)).toEqual(['response-variant-added']);
    expect(changes[0]!.message).toContain('Bot');
  });

  it('pairs renamed variants by shape and keeps diffing inside them', () => {
    const before = { OldUser: obj({ id: str, login: str, email: str }) };
    const after = { User: obj({ id: str, login: str }), Org: obj({ id: { type: 'integer' }, members: { type: 'array' } }) };
    const changes = diff(
      respSpec({ $ref: '#/components/schemas/OldUser' }, before),
      respSpec({ oneOf: [{ $ref: '#/components/schemas/Org' }, { $ref: '#/components/schemas/User' }] }, after),
    );
    expect(rules(changes)).toEqual(['response-property-removed', 'response-variant-added']);
    expect(changes.find((c) => c.rule === 'response-variant-added')!.message).toContain('Org');
  });

  it('flags a request union collapsing to a single schema', () => {
    const a = bodySpec({ oneOf: [str, { type: 'integer' }] });
    expect(rules(diff(a, bodySpec(str)))).toEqual(['request-variant-removed']);
  });

  it('ignores writeOnly properties in responses', () => {
    expect(diff(respSpec(obj({ pw: { type: 'string', writeOnly: true } })), respSpec(obj({})))).toEqual([]);
  });

  it('warns on new response variants', () => {
    expect(rules(diff(respSpec({ oneOf: [str] }), respSpec({ oneOf: [str, { type: 'integer' }] })))).toEqual(['response-variant-added']);
  });

  it('does not flag non-$ref identical schemas', () => {
    const s = obj({ a: str, b: { type: 'array', items: { type: 'integer', minimum: 0 } } }, ['a']);
    expect(diff(respSpec(s), respSpec(structuredClone(s)))).toEqual([]);
  });

  it('includes a JSON pointer into the head document', () => {
    const comps = { Pet: obj({ name: str }, ['name']) };
    const changes = diff(respSpec({ $ref: '#/components/schemas/Pet' }, comps), respSpec({ $ref: '#/components/schemas/Pet' }, { Pet: obj({ name: str }) }));
    expect(changes[0]!.pointer).toBe('#/components/schemas/Pet/properties/name');
  });
});
