import { applyConfig, type Config } from '../config.js';
import { SEVERITY_ORDER, summarize, type Change, type OpenAPIDocument, type Report } from '../model.js';
import { DiffContext } from './context.js';
import { diffOperations } from './operations.js';

export interface DiffOptions {
  config?: Config;
}

/**
 * Compare two OpenAPI 3.x documents and classify every difference by its impact on
 * existing consumers. Both documents must have external `$ref`s bundled already.
 */
export function diffSpecs(base: OpenAPIDocument, head: OpenAPIDocument, options: DiffOptions = {}): Report {
  const ctx = new DiffContext(base, head);
  diffOperations(ctx);
  const deduped = dedupe(ctx.changes);
  const sorted = deduped.sort(
    (a, b) =>
      SEVERITY_ORDER[b.severity] - SEVERITY_ORDER[a.severity] ||
      (a.operation ?? '').localeCompare(b.operation ?? '') ||
      a.rule.localeCompare(b.rule),
  );
  const { changes, ignored } = applyConfig(sorted, options.config ?? {});
  return { changes, ignored, summary: summarize(changes) };
}

function dedupe(changes: Change[]): Change[] {
  const seen = new Set<string>();
  return changes.filter((c) => {
    const k = `${c.rule}|${c.operation}|${c.message}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** True if any change is at or above the given severity. */
export function hasFailures(report: Report, failOn: Config['failOn'] = 'breaking'): boolean {
  if (failOn === 'never') return false;
  const threshold = SEVERITY_ORDER[failOn];
  return report.changes.some((c) => SEVERITY_ORDER[c.severity] >= threshold);
}
