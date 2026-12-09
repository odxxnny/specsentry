import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { parseConfig, type Config, type FailOn } from '../config.js';
import { diffSpecs, hasFailures } from '../diff/index.js';
import { format, FORMATS, type Format } from '../format/index.js';
import { createLocator } from '../locate.js';
import type { Severity } from '../model.js';
import { RULES } from '../rules.js';
import { loadSource } from './sources.js';
import { VERSION } from './version.js';

export interface IO {
  stdout: (s: string) => void;
  stderr: (s: string) => void;
  stdin: () => Promise<string>;
  cwd: string;
  env: Record<string, string | undefined>;
  isTTY: boolean;
}

export const EXIT = { OK: 0, FAILED: 1, ERROR: 2 } as const;

const HELP = `specsentry ${VERSION}
Catch breaking changes in OpenAPI 3.x specs before your API consumers do.

Usage
  specsentry diff <base> <head> [options]
  specsentry rules [--format json]
  specsentry --help | --version

Sources (<base> and <head>)
  path/to/openapi.yaml         a local YAML or JSON file
  -                            read from stdin
  https://host/openapi.json    fetch over HTTP(S)
  git:<ref>:<path>             the file as it was at a git revision,
                               e.g. git:origin/main:openapi.yaml

Options
  -f, --format <fmt>           text (default), json, markdown, github
      --fail-on <level>        exit 1 if any change is at least: breaking
                               (default), warning, info, or never
      --min-severity <level>   hide changes below this level in the output
  -c, --config <file>          config file (default: .specsentry.yaml if present)
      --no-color               disable colours (also honours NO_COLOR)
  -o, --output <file>          also write the report to a file

Exit codes
  0  no changes at or above --fail-on
  1  changes at or above --fail-on were found
  2  usage error, unreadable spec, or invalid config

Docs: https://github.com/odxxnny/specsentry
`;

const LEVELS = ['breaking', 'warning', 'info'];

export async function run(argv: string[], io: IO): Promise<number> {
  try {
    return await main(argv, io);
  } catch (err) {
    io.stderr(`specsentry: ${(err as Error).message}\n`);
    return EXIT.ERROR;
  }
}

async function main(argv: string[], io: IO): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      format: { type: 'string', short: 'f' },
      'fail-on': { type: 'string' },
      'min-severity': { type: 'string' },
      config: { type: 'string', short: 'c' },
      color: { type: 'boolean' },
      'no-color': { type: 'boolean' },
      output: { type: 'string', short: 'o' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  });

  if (values.version) {
    io.stdout(`${VERSION}\n`);
    return EXIT.OK;
  }
  const [command, ...rest] = positionals;
  if (values.help || !command) {
    io.stdout(HELP);
    return values.help ? EXIT.OK : EXIT.ERROR;
  }

  const fmt = (values.format ?? 'text') as Format;
  if (!FORMATS.includes(fmt)) throw new Error(`unknown --format "${fmt}" (expected ${FORMATS.join(', ')})`);

  if (command === 'rules') {
    if (fmt === 'json') io.stdout(JSON.stringify(RULES, null, 2) + '\n');
    else {
      const w = Math.max(...RULES.map((r) => r.id.length));
      for (const r of RULES) io.stdout(`${r.id.padEnd(w)}  ${r.severity.padEnd(8)}  ${r.description}\n`);
    }
    return EXIT.OK;
  }

  if (command !== 'diff') throw new Error(`unknown command "${command}". Run specsentry --help.`);
  if (rest.length !== 2) throw new Error('diff needs exactly two specs: specsentry diff <base> <head>');
  const [baseSrc, headSrc] = rest as [string, string];

  const config = await loadConfig(values.config, io.cwd);
  const failOn = (values['fail-on'] ?? config.failOn ?? 'breaking') as FailOn;
  if (![...LEVELS, 'never'].includes(failOn)) throw new Error(`invalid --fail-on "${failOn}"`);
  const minSeverity = values['min-severity'] as Severity | undefined;
  if (minSeverity && !LEVELS.includes(minSeverity)) throw new Error(`invalid --min-severity "${minSeverity}"`);

  const [base, head] = await Promise.all([
    loadSource(baseSrc, io.cwd, io.stdin),
    loadSource(headSrc, io.cwd, io.stdin),
  ]);
  const report = diffSpecs(base.doc, head.doc, { config });

  const color = !values['no-color'] && !io.env.NO_COLOR && (values.color === true || (io.isTTY && io.env.TERM !== 'dumb'));
  const opts = { color, baseLabel: base.label, headLabel: head.label, ...(minSeverity ? { minSeverity } : {}) };
  let out: string;
  if (fmt === 'github') {
    out = formatGithubWithLines(report, head, opts);
  } else {
    out = format(report, fmt, opts);
  }
  io.stdout(out);
  if (values.output) {
    const { writeFile } = await import('node:fs/promises');
    await writeFile(resolve(io.cwd, values.output), fmt === 'text' ? format(report, fmt, { ...opts, color: false }) : out);
  }
  return hasFailures(report, failOn) ? EXIT.FAILED : EXIT.OK;
}

/** GitHub annotations with file + line, so errors appear inline on the PR diff. */
function formatGithubWithLines(
  report: ReturnType<typeof diffSpecs>,
  head: { text: string; file?: string },
  opts: { minSeverity?: Severity },
): string {
  if (!head.file) return format(report, 'github', opts);
  const locate = createLocator(head.text);
  const base = format(report, 'github', { ...opts, headFile: head.file }).split('\n');
  const visible = report.changes.filter((c) => !opts.minSeverity || LEVELS.indexOf(c.severity) <= LEVELS.indexOf(opts.minSeverity));
  return (
    base
      .map((line, i) => {
        const ch = visible[i];
        if (!ch || ch.pointer.includes('x-specsentry-bundled')) return line;
        const ln = locate(ch.pointer);
        return ln ? line.replace(/^(::\w+ file=[^,]*)/, `$1,line=${ln}`) : line;
      })
      .join('\n')
  );
}

async function loadConfig(explicit: string | undefined, cwd: string): Promise<Config> {
  const candidates = explicit ? [explicit] : ['.specsentry.yaml', '.specsentry.yml'];
  for (const c of candidates) {
    const p = resolve(cwd, c);
    if (!existsSync(p)) {
      if (explicit) throw new Error(`config file not found: ${explicit}`);
      continue;
    }
    try {
      return parseConfig(await readFile(p, 'utf8'));
    } catch (err) {
      throw new Error(`${c}: ${(err as Error).message}`);
    }
  }
  return {};
}
