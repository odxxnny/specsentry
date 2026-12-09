// Packs the library, installs the tarball into a scratch project and runs the CLI from it,
// so CI proves the published artifact works, not just the source tree.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const opts = { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8', shell: process.platform === 'win32' };
const root = resolve('.');
const tarball = execFileSync(npm, ['pack', '--silent'], { ...opts, cwd: root }).trim().split('\n').pop();
const dir = mkdtempSync(join(tmpdir(), 'specsentry-pack-'));
writeFileSync(join(dir, 'package.json'), '{"name":"scratch","private":true,"type":"module"}');
execFileSync(npm, ['install', '--no-audit', '--no-fund', join(root, tarball)], { ...opts, cwd: dir });
const bin = join(dir, 'node_modules', 'specsentry', 'dist', 'cli', 'bin.js');
const version = execFileSync(process.execPath, [bin, '--version'], opts).trim();
console.log(`installed specsentry ${version} from ${tarball}`);
let code = 0;
try {
  execFileSync(process.execPath, [bin, 'diff', join(root, 'examples/petstore-v1.yaml'), join(root, 'examples/petstore-v2.yaml')], opts);
} catch (e) {
  code = e.status;
}
if (code !== 1) throw new Error(`expected exit 1 for breaking example, got ${code}`);
writeFileSync(join(dir, 'api.mjs'), "import { diffSpecs, parseSpec } from 'specsentry'; console.log(typeof diffSpecs, typeof parseSpec);");
const api = execFileSync(process.execPath, [join(dir, 'api.mjs')], { ...opts, cwd: dir }).trim();
if (api !== 'function function') throw new Error(`library import failed: ${api}`);
console.log('pack check passed');
