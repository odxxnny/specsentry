/** How much a change matters to existing API consumers. */
export type Severity = 'breaking' | 'warning' | 'info';

export const SEVERITY_ORDER: Record<Severity, number> = { info: 0, warning: 1, breaking: 2 };

/** A single detected difference between two API descriptions. */
export interface Change {
  /** Stable rule identifier, e.g. `response-property-removed`. */
  rule: string;
  severity: Severity;
  /** Human-readable summary of the change. */
  message: string;
  /** Operation the change belongs to, e.g. `GET /pets/{id}`. Absent for document-level changes. */
  operation?: string;
  /** JSON pointer into the *head* (new) document, or the base document when the item was removed. */
  pointer: string;
  before?: unknown;
  after?: unknown;
}

export interface Summary {
  breaking: number;
  warning: number;
  info: number;
  total: number;
}

export interface Report {
  changes: Change[];
  /** Changes that were matched by an `ignore` entry in the config. */
  ignored: Change[];
  summary: Summary;
}

export type OpenAPIDocument = Record<string, unknown>;

export function summarize(changes: Change[]): Summary {
  const s: Summary = { breaking: 0, warning: 0, info: 0, total: changes.length };
  for (const c of changes) s[c.severity]++;
  return s;
}
