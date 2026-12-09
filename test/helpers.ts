import { diffSpecs } from '../src/index.js';
import type { Change, OpenAPIDocument } from '../src/index.js';

type Obj = Record<string, unknown>;

export function spec(paths: Obj, components: Obj = {}, extra: Obj = {}): OpenAPIDocument {
  return { openapi: '3.0.3', info: { title: 't', version: '1' }, paths, components, ...extra };
}

/** A POST /things operation whose request body and 200 response both use `schema`. */
export function bodySpec(requestSchema: unknown, responseSchema: unknown = { type: 'object' }, components: Obj = {}) {
  return spec(
    {
      '/things': {
        post: {
          requestBody: { required: true, content: { 'application/json': { schema: requestSchema } } },
          responses: { '200': { description: 'ok', content: { 'application/json': { schema: responseSchema } } } },
        },
      },
    },
    { schemas: components },
  );
}

export function respSpec(schema: unknown, components: Obj = {}) {
  return spec(
    { '/things': { get: { responses: { '200': { description: 'ok', content: { 'application/json': { schema } } } } } } },
    { schemas: components },
  );
}

export function diff(a: OpenAPIDocument, b: OpenAPIDocument): Change[] {
  return diffSpecs(a, b).changes;
}

export const rules = (changes: Change[]) => changes.map((c) => c.rule).sort();
