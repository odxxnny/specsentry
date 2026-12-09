import type { Change, OpenAPIDocument } from '../model.js';
import { ruleSeverity, type RuleId } from '../rules.js';

export type Direction = 'request' | 'response';

export interface Emit {
  operation?: string;
  pointer: string;
  before?: unknown;
  after?: unknown;
}

export class DiffContext {
  readonly changes: Change[] = [];
  constructor(
    readonly base: OpenAPIDocument,
    readonly head: OpenAPIDocument,
  ) {}

  emit(rule: RuleId, message: string, e: Emit): void {
    const change: Change = { rule, severity: ruleSeverity(rule), message, pointer: e.pointer };
    if (e.operation) change.operation = e.operation;
    if (e.before !== undefined) change.before = e.before;
    if (e.after !== undefined) change.after = e.after;
    this.changes.push(change);
  }
}
