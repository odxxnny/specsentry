import type { Severity } from './model.js';

export interface RuleInfo {
  id: string;
  severity: Severity;
  description: string;
}

const r = (id: string, severity: Severity, description: string): RuleInfo => ({ id, severity, description });

/**
 * The rule catalog. Every change specsentry reports carries one of these ids, so
 * users can silence or re-grade individual rules in their config file.
 */
export const RULES = [
  // Operations
  r('operation-removed', 'breaking', 'An operation (path + method) was removed.'),
  r('operation-added', 'info', 'A new operation was added.'),
  r('operation-deprecated', 'info', 'An operation was marked as deprecated.'),
  r('operation-id-changed', 'warning', 'operationId changed; generated SDK method names will change.'),
  // Parameters
  r('request-parameter-required-added', 'breaking', 'A new required parameter was added.'),
  r('request-parameter-optional-added', 'info', 'A new optional parameter was added.'),
  r('request-parameter-removed', 'warning', 'A parameter was removed; clients still sending it may be rejected.'),
  r('request-parameter-became-required', 'breaking', 'An optional parameter became required.'),
  r('request-parameter-became-optional', 'info', 'A required parameter became optional.'),
  // Request body
  r('request-body-required-added', 'breaking', 'A required request body was added.'),
  r('request-body-optional-added', 'info', 'An optional request body was added.'),
  r('request-body-became-required', 'breaking', 'An optional request body became required.'),
  r('request-body-removed', 'warning', 'The request body was removed.'),
  r('request-media-type-removed', 'breaking', 'A request media type is no longer accepted.'),
  r('request-media-type-added', 'info', 'A new request media type is accepted.'),
  // Request schemas
  r('request-property-required-added', 'breaking', 'A new required property was added to a request schema.'),
  r('request-property-optional-added', 'info', 'A new optional property was added to a request schema.'),
  r('request-property-became-required', 'breaking', 'An optional request property became required.'),
  r('request-property-became-optional', 'info', 'A required request property became optional.'),
  r('request-property-removed', 'warning', 'A property was removed from a request schema.'),
  r('request-type-narrowed', 'breaking', 'A request value accepts fewer types than before.'),
  r('request-type-widened', 'info', 'A request value accepts more types than before.'),
  r('request-enum-value-removed', 'breaking', 'A request enum no longer accepts a value.'),
  r('request-enum-value-added', 'info', 'A request enum accepts a new value.'),
  r('request-constraint-tightened', 'breaking', 'A request validation constraint got stricter (length, range, pattern, items).'),
  r('request-constraint-loosened', 'info', 'A request validation constraint got looser.'),
  r('request-additional-properties-disallowed', 'breaking', 'A request object no longer allows additional properties.'),
  r('request-variant-removed', 'breaking', 'A oneOf/anyOf variant was removed from a request schema.'),
  r('request-variant-added', 'info', 'A oneOf/anyOf variant was added to a request schema.'),
  // Responses
  r('response-success-status-removed', 'breaking', 'A 2xx/3xx response was removed.'),
  r('response-status-removed', 'warning', 'A non-success response was removed.'),
  r('response-status-added', 'info', 'A new response status was documented.'),
  r('response-media-type-removed', 'breaking', 'A response media type is no longer produced.'),
  r('response-media-type-added', 'info', 'A new response media type is produced.'),
  r('response-header-removed', 'warning', 'A documented response header was removed.'),
  // Response schemas
  r('response-property-removed', 'breaking', 'A property was removed from a response schema.'),
  r('response-property-added', 'info', 'A property was added to a response schema.'),
  r('response-property-became-optional', 'breaking', 'A response property is no longer guaranteed to be present.'),
  r('response-property-became-required', 'info', 'A response property is now always present.'),
  r('response-type-widened', 'breaking', 'A response value can now have more types than before (e.g. became nullable).'),
  r('response-type-narrowed', 'info', 'A response value can have fewer types than before.'),
  r('response-enum-value-added', 'warning', 'A response enum can return a new value; strict clients may fail.'),
  r('response-enum-value-removed', 'info', 'A response enum no longer returns a value.'),
  r('response-constraint-loosened', 'warning', 'A response constraint got looser; clients relying on it may break.'),
  r('response-constraint-tightened', 'info', 'A response constraint got stricter.'),
  r('response-variant-added', 'warning', 'A oneOf/anyOf variant was added to a response schema.'),
  r('response-variant-removed', 'info', 'A oneOf/anyOf variant was removed from a response schema.'),
  // Both directions
  r('type-changed', 'breaking', 'A value changed to an incompatible type.'),
  r('format-changed', 'warning', 'A string/number format changed (e.g. date -> date-time).'),
  // Security
  r('security-requirement-added', 'breaking', 'An operation that needed no auth now requires it.'),
  r('security-requirement-changed', 'warning', 'The security schemes an operation accepts changed.'),
  r('security-requirement-removed', 'info', 'An operation no longer requires authentication.'),
  r('security-scope-added', 'breaking', 'An OAuth2/OIDC scope is now required.'),
] as const satisfies readonly RuleInfo[];

export type RuleId = (typeof RULES)[number]['id'];

export const RULES_BY_ID: ReadonlyMap<string, RuleInfo> = new Map(RULES.map((x) => [x.id, x]));

export function ruleSeverity(id: RuleId): Severity {
  return RULES_BY_ID.get(id)!.severity;
}
