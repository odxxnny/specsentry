import { parse as parseYaml } from 'yaml';
import type { OpenAPIDocument } from './model.js';

export class SpecError extends Error {
  constructor(message: string, readonly source?: string) {
    super(source ? `${source}: ${message}` : message);
    this.name = 'SpecError';
  }
}

/**
 * Parse an OpenAPI document from YAML or JSON text. JSON is valid YAML, but we try
 * JSON.parse first because it is much faster on large machine-generated specs.
 * Browser-safe: no filesystem access.
 */
export function parseSpec(text: string, source?: string): OpenAPIDocument {
  let doc: unknown;
  const trimmed = text.trimStart();
  if (trimmed.startsWith('{')) {
    try {
      doc = JSON.parse(text);
    } catch {
      /* fall through to YAML for better error messages */
    }
  }
  if (doc === undefined) {
    try {
      doc = parseYaml(text, { maxAliasCount: 10_000, merge: true });
    } catch (err) {
      throw new SpecError(`could not parse YAML/JSON: ${(err as Error).message.split('\n')[0]}`, source);
    }
  }
  return assertOpenAPI(doc, source);
}

export function assertOpenAPI(doc: unknown, source?: string): OpenAPIDocument {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    throw new SpecError('document is not an object', source);
  }
  const d = doc as OpenAPIDocument;
  if (typeof d.swagger === 'string') {
    throw new SpecError(
      `Swagger ${d.swagger} is not supported; convert it to OpenAPI 3 first (e.g. with swagger2openapi)`,
      source,
    );
  }
  if (typeof d.openapi !== 'string' || !/^3\.[01]\./.test(d.openapi)) {
    throw new SpecError('missing or unsupported "openapi" version (expected 3.0.x or 3.1.x)', source);
  }
  return d;
}
