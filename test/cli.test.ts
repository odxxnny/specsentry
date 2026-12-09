import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { run, type IO } from '../src/cli/run.js';

const root = resolve(import.meta.dirname, '..');
const v1 = 'examples/petstore-v1.yaml';
const v2 = 'examples/petstore-v2.yaml';

async function cli(args: string[], opts: Partial<IO> = {}) {
  let stdout = '';
  let stderr = '';
  const code = await run(args, {
    stdout: (s) => (stdout += s),
    stderr: (s) => (stderr += s),
    stdin: async () => '',
    cwd: root,
    env: {},
    isTTY: false,
    ...opts,
  });
  return { code, stdout, stderr };
}

describe('cli', () => {
  it('prints help and version', async () => {
    expect((await cli(['--help'])).stdout).toContain('Usage');
    expect((await cli([])).code).toBe(2);
    expect((await cli(['--version'])).stdout).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('lists rules as text and json', async () => {
    expect((await cli(['rules'])).stdout).toContain('operation-removed');
    const rules = JSON.parse((await cli(['rules', '-f', 'json'])).stdout);
    expect(rules.length).toBeGreaterThan(40);
  });

  it('exits 1 on breaking changes and 0 when told not to fail', async () => {
    const r = await cli(['diff', v1, v2]);
    expect(r.code).toBe(1);
    expect(r.stdout).toContain('14 breaking');
    expect((await cli(['diff', v1, v2, '--fail-on', 'never'])).code).toBe(0);
    expect((await cli(['diff', v1, v1])).code).toBe(0);
  });

  it('emits json, markdown and github formats', async () => {
    expect(JSON.parse((await cli(['diff', v1, v2, '-f', 'json'])).stdout).summary.breaking).toBe(14);
    expect((await cli(['diff', v1, v2, '-f', 'markdown'])).stdout).toContain('## specsentry');
    const gh = (await cli(['diff', v1, v2, '-f', 'github', '--min-severity', 'warning'])).stdout;
    expect(gh).toMatch(/::error file=examples\/petstore-v2.yaml,line=\d+,title=/);
    expect(gh).not.toContain('::notice');
  });

  it('reads stdin', async () => {
    const text = readFileSync(join(root, v2), 'utf8');
    const r = await cli(['diff', v1, '-', '-f', 'json'], { stdin: async () => text });
    expect(JSON.parse(r.stdout).summary.breaking).toBe(14);
  });

  it('applies a config file and writes --output', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'specsentry-'));
    copyFileSync(join(root, v1), join(dir, 'a.yaml'));
    copyFileSync(join(root, v2), join(dir, 'b.yaml'));
    writeFileSync(join(dir, '.specsentry.yaml'), 'failOn: never\nignore:\n  - operation: "DELETE /**"\n    reason: test\n');
    const r = await cli(['diff', 'a.yaml', 'b.yaml', '-o', 'report.txt'], { cwd: dir });
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('13 breaking');
    expect(r.stdout).toContain('1 change(s) ignored');
    expect(readFileSync(join(dir, 'report.txt'), 'utf8')).toContain('13 breaking');
  });

  it('reports usage and input errors with exit code 2', async () => {
    expect((await cli(['diff', v1])).code).toBe(2);
    expect((await cli(['frobnicate'])).stderr).toContain('unknown command');
    expect((await cli(['diff', v1, v2, '-f', 'xml'])).stderr).toContain('unknown --format');
    expect((await cli(['diff', v1, v2, '--fail-on', 'x'])).code).toBe(2);
    expect((await cli(['diff', v1, v2, '--min-severity', 'x'])).code).toBe(2);
    expect((await cli(['diff', v1, 'nope.yaml'])).stderr).toContain('nope.yaml');
    expect((await cli(['diff', v1, v2, '-c', 'nope.yaml'])).stderr).toContain('config file not found');
    expect((await cli(['diff', v1, 'package.json'])).stderr).toContain('unsupported "openapi" version');
    expect((await cli(['diff', 'git:bad', v2])).stderr).toContain('invalid git source');
  });

  it('rejects Swagger 2.0 with a helpful hint', async () => {
    const r = await cli(['diff', '-', v2], { stdin: async () => 'swagger: "2.0"\n' });
    expect(r.stderr).toContain('swagger2openapi');
  });

  it('reads specs from git revisions, including external refs', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'specsentry-git-'));
    const git = (...a: string[]) => execFileSync('git', a, { cwd: dir, stdio: 'pipe' });
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 't@example.com');
    git('config', 'user.name', 't');
    const fx = join(root, 'test/fixtures');
    cpSync(join(fx, 'multi-v1'), dir, { recursive: true });
    git('add', '.');
    git('commit', '-qm', 'v1');
    cpSync(join(fx, 'multi-v2'), dir, { recursive: true });
    const r = await cli(['diff', 'git:HEAD:openapi.yaml', 'openapi.yaml', '-f', 'json'], { cwd: dir });
    expect(r.stderr).toBe('');
    expect(JSON.parse(r.stdout).changes.map((c: { rule: string }) => c.rule)).toEqual(['response-type-widened']);
    const missing = await cli(['diff', 'git:HEAD:nope.yaml', 'openapi.yaml'], { cwd: dir });
    expect(missing.stderr).toContain('git show HEAD:nope.yaml failed');
  });
});

describe.runIf(existsSync(join(root, 'dist/cli/bin.js')))('built binary', () => {
  it('runs end to end', () => {
    const r = spawnSync(process.execPath, [join(root, 'dist/cli/bin.js'), 'diff', v1, v2], { cwd: root, encoding: 'utf8' });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('DELETE /pets/{petId} was removed');
  });
});
