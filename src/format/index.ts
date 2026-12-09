import type { Change, Report, Severity } from '../model.js';
import { SEVERITY_ORDER } from '../model.js';

export type Format = 'text' | 'json' | 'markdown' | 'github';
export const FORMATS: readonly Format[] = ['text', 'json', 'markdown', 'github'];

export interface FormatOptions {
  color?: boolean;
  /** Hide changes below this severity. */
  minSeverity?: Severity;
  baseLabel?: string;
  headLabel?: string;
  /** File path of the head spec, for GitHub annotations. */
  headFile?: string;
}

const visible = (r: Report, o: FormatOptions) =>
  r.changes.filter((c) => SEVERITY_ORDER[c.severity] >= SEVERITY_ORDER[o.minSeverity ?? 'info']);

function groupByOperation(changes: Change[]): Map<string, Change[]> {
  const groups = new Map<string, Change[]>();
  for (const c of changes) {
    const k = c.operation ?? '(document)';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(c);
  }
  return groups;
}

// ---- text ------------------------------------------------------------------

const ansi = (code: string) => (s: string) => `\x1b[${code}m${s}\x1b[0m`;
const plain = (s: string) => s;

export function formatText(report: Report, o: FormatOptions = {}): string {
  const c = o.color
    ? { red: ansi('31'), yellow: ansi('33'), blue: ansi('36'), dim: ansi('2'), bold: ansi('1'), green: ansi('32') }
    : { red: plain, yellow: plain, blue: plain, dim: plain, bold: plain, green: plain };
  const icon: Record<Severity, string> = { breaking: c.red('✖'), warning: c.yellow('▲'), info: c.blue('●') };
  const tag: Record<Severity, string> = {
    breaking: c.red('breaking'),
    warning: c.yellow('warning '),
    info: c.blue('info    '),
  };
  const lines: string[] = [];
  if (o.baseLabel && o.headLabel) lines.push(c.dim(`${o.baseLabel} → ${o.headLabel}`), '');
  const s = report.summary;
  if (s.total === 0) {
    lines.push(c.green('✔ No changes detected.'));
  } else {
    lines.push(
      `${icon.breaking} ${c.bold(String(s.breaking))} breaking   ${icon.warning} ${c.bold(String(s.warning))} warning   ${icon.info} ${c.bold(String(s.info))} info`,
      '',
    );
    const shown = visible(report, o);
    for (const [op, items] of groupByOperation(shown)) {
      lines.push(c.bold(op));
      for (const ch of items) {
        const msg = ch.operation && ch.message.startsWith(`${ch.operation}: `) ? ch.message.slice(ch.operation.length + 2) : ch.message;
        lines.push(`  ${icon[ch.severity]} ${tag[ch.severity]}  ${msg} ${c.dim(`[${ch.rule}]`)}`);
      }
      lines.push('');
    }
    const hidden = report.changes.length - shown.length;
    if (hidden > 0) lines.push(c.dim(`${hidden} lower-severity change(s) hidden.`));
  }
  if (report.ignored.length) lines.push(c.dim(`${report.ignored.length} change(s) ignored by config.`));
  return lines.join('\n').replace(/\n+$/, '') + '\n';
}

// ---- json ------------------------------------------------------------------

export function formatJson(report: Report): string {
  return JSON.stringify(report, null, 2) + '\n';
}

// ---- markdown (PR comments / job summaries) ---------------------------------

const mdEscape = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

export function formatMarkdown(report: Report, o: FormatOptions = {}): string {
  const s = report.summary;
  const out: string[] = ['## specsentry: API change report', ''];
  if (s.total === 0) {
    out.push('✅ No API changes detected.');
  } else {
    const verdict = s.breaking > 0 ? `🚨 **${s.breaking} breaking change${s.breaking > 1 ? 's' : ''}**` : '✅ **No breaking changes**';
    out.push(`${verdict} · ${s.warning} warning · ${s.info} info`, '');
    const shown = visible(report, o);
    const emoji: Record<Severity, string> = { breaking: '🔴', warning: '🟡', info: '🔵' };
    const section = (title: string, sev: Severity[], open: boolean) => {
      const items = shown.filter((ch) => sev.includes(ch.severity));
      if (!items.length) return;
      out.push(`<details${open ? ' open' : ''}><summary><b>${title} (${items.length})</b></summary>`, '');
      out.push('| | Operation | Change | Rule |', '|---|---|---|---|');
      for (const ch of items) {
        const msg = ch.operation && ch.message.startsWith(`${ch.operation}: `) ? ch.message.slice(ch.operation.length + 2) : ch.message;
        out.push(`| ${emoji[ch.severity]} | \`${mdEscape(ch.operation ?? '-')}\` | ${mdEscape(msg)} | \`${ch.rule}\` |`);
      }
      out.push('', '</details>', '');
    };
    section('Breaking changes', ['breaking'], true);
    section('Warnings', ['warning'], s.breaking === 0);
    section('Non-breaking changes', ['info'], false);
  }
  if (report.ignored.length) out.push(`_${report.ignored.length} change(s) ignored by config._`);
  return out.join('\n').replace(/\n+$/, '') + '\n';
}

// ---- GitHub Actions workflow commands --------------------------------------

const ghEscapeData = (s: string) => s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const ghEscapeProp = (s: string) => ghEscapeData(s).replace(/:/g, '%3A').replace(/,/g, '%2C');

export function formatGithub(report: Report, o: FormatOptions = {}): string {
  const level: Record<Severity, string> = { breaking: 'error', warning: 'warning', info: 'notice' };
  const lines = visible(report, o).map((ch) => {
    const props = [`title=${ghEscapeProp(`${ch.rule}`)}`];
    if (o.headFile) props.unshift(`file=${ghEscapeProp(o.headFile)}`);
    return `::${level[ch.severity]} ${props.join(',')}::${ghEscapeData(ch.message)}`;
  });
  const s = report.summary;
  lines.push(`specsentry: ${s.breaking} breaking, ${s.warning} warning, ${s.info} info`);
  return lines.join('\n') + '\n';
}

export function format(report: Report, fmt: Format, o: FormatOptions = {}): string {
  switch (fmt) {
    case 'json':
      return formatJson(report);
    case 'markdown':
      return formatMarkdown(report, o);
    case 'github':
      return formatGithub(report, o);
    default:
      return formatText(report, o);
  }
}
