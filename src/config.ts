import { parse as parseYaml } from 'yaml';
import type { Change, Severity } from './model.js';
import { RULES_BY_ID } from './rules.js';

export type FailOn = Severity | 'never';

export interface IgnoreEntry {
  /** Rule id to ignore. Omit to match any rule. */
  rule?: string;
  /** Operation glob, e.g. `GET /internal/*` or `* /admin/**`. Omit to match any operation. */
  operation?: string;
  /** Why this is accepted. Shown in reports; strongly encouraged. */
  reason?: string;
}

export interface Config {
  failOn?: FailOn;
  /** Override the severity of a rule, or turn it off. */
  rules?: Record<string, Severity | 'off'>;
  ignore?: IgnoreEntry[];
}

const SEVERITIES = new Set(['breaking', 'warning', 'info']);

export class ConfigError extends Error {
  override name = 'ConfigError';
}

/** Parse and validate a `.specsentry.yaml` file. Unknown keys and rule ids are errors, to catch typos early. */
export function parseConfig(text: string): Config {
  const raw: unknown = text.trim() ? parseYaml(text) : {};
  if (raw === null || raw === undefined) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new ConfigError('config must be a mapping');
  const cfg = raw as Record<string, unknown>;
  for (const k of Object.keys(cfg)) {
    if (!['failOn', 'rules', 'ignore'].includes(k)) throw new ConfigError(`unknown config key "${k}"`);
  }
  if (cfg.failOn !== undefined && !(SEVERITIES.has(String(cfg.failOn)) || cfg.failOn === 'never')) {
    throw new ConfigError(`failOn must be one of breaking, warning, info, never (got "${String(cfg.failOn)}")`);
  }
  if (cfg.rules !== undefined) {
    if (typeof cfg.rules !== 'object' || cfg.rules === null) throw new ConfigError('rules must be a mapping');
    for (const [id, sev] of Object.entries(cfg.rules)) {
      if (!RULES_BY_ID.has(id)) throw new ConfigError(`unknown rule "${id}" (run \`specsentry rules\` to list them)`);
      if (!(SEVERITIES.has(String(sev)) || sev === 'off')) {
        throw new ConfigError(`rule "${id}": severity must be breaking, warning, info or off`);
      }
    }
  }
  if (cfg.ignore !== undefined) {
    if (!Array.isArray(cfg.ignore)) throw new ConfigError('ignore must be a list');
    cfg.ignore.forEach((e, i) => {
      if (typeof e !== 'object' || e === null) throw new ConfigError(`ignore[${i}] must be a mapping`);
      const entry = e as Record<string, unknown>;
      if (entry.rule === undefined && entry.operation === undefined) {
        throw new ConfigError(`ignore[${i}] needs at least "rule" or "operation"`);
      }
      if (entry.rule !== undefined && !RULES_BY_ID.has(String(entry.rule))) {
        throw new ConfigError(`ignore[${i}]: unknown rule "${String(entry.rule)}"`);
      }
    });
  }
  return cfg as Config;
}

/** Turn an operation glob into a RegExp. `*` matches within a segment, `**` across segments. */
export function globToRegExp(glob: string): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === '*') {
      if (glob[i + 1] === '*') {
        re += '.*';
        i++;
      } else re += '[^/]*';
    } else re += c.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`, 'i');
}

export function applyConfig(changes: Change[], cfg: Config): { changes: Change[]; ignored: Change[] } {
  const matchers = (cfg.ignore ?? []).map((e) => ({
    rule: e.rule,
    op: e.operation ? globToRegExp(e.operation) : undefined,
  }));
  const kept: Change[] = [];
  const ignored: Change[] = [];
  for (const c of changes) {
    const override = cfg.rules?.[c.rule];
    if (override === 'off') continue;
    const change = override ? { ...c, severity: override } : c;
    const hit = matchers.some(
      (m) => (!m.rule || m.rule === c.rule) && (!m.op || (c.operation !== undefined && m.op.test(c.operation))),
    );
    (hit ? ignored : kept).push(change);
  }
  return { changes: kept, ignored };
}
