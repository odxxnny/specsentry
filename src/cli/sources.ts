import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { posix, relative, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { loadAndBundle, type Loader } from '../bundle.js';
import type { OpenAPIDocument } from '../model.js';

const exec = promisify(execFile);

export interface LoadedSpec {
  doc: OpenAPIDocument;
  text: string;
  label: string;
  /** Repository-relative path when the spec is a local file, for annotations. */
  file?: string;
}

/**
 * Load a spec from one of:
 *   - a file path                 openapi.yaml
 *   - stdin                       -
 *   - a URL                       https://example.com/openapi.json
 *   - a file at a git revision    git:origin/main:openapi.yaml
 */
export async function loadSource(spec: string, cwd: string, stdin: () => Promise<string>): Promise<LoadedSpec> {
  if (spec === '-') {
    const text = await stdin();
    const url = pathToFileURL(resolve(cwd, '<stdin>')).href;
    return { text, label: 'stdin', doc: await loadAndBundle(text, url, fileLoader, 'stdin') };
  }
  if (/^https?:\/\//.test(spec)) {
    const text = await httpLoader(spec);
    return { text, label: spec, doc: await loadAndBundle(text, spec, httpLoader) };
  }
  if (spec.startsWith('git:')) {
    const m = /^git:(.+?):(.+)$/.exec(spec);
    if (!m) throw new Error(`invalid git source "${spec}" (expected git:<ref>:<path>)`);
    const [, ref, path] = m as unknown as [string, string, string];
    // --show-prefix is the cwd's path inside the repo; using it (rather than comparing absolute
    // paths with --show-toplevel) avoids symlink and Windows short-path mismatches.
    const prefix = (await exec('git', ['rev-parse', '--show-prefix'], { cwd })).stdout.trim();
    const abs = resolve(cwd, path);
    const loader = gitLoader(ref, cwd, prefix);
    const url = pathToFileURL(abs).href;
    const text = await loader(url);
    return { text, label: `${ref}:${path}`, doc: await loadAndBundle(text, url, loader, `${ref}:${path}`) };
  }
  const abs = resolve(cwd, spec);
  const url = pathToFileURL(abs).href;
  const text = await fileLoader(url);
  return { text, label: spec, file: relative(cwd, abs).split('\\').join('/'), doc: await loadAndBundle(text, url, fileLoader, spec) };
}

const fileLoader: Loader = (url) => readFile(fileURLToPath(url), 'utf8');

const httpLoader: Loader = async (url) => {
  const res = await fetch(url, { headers: { accept: 'application/yaml, application/json;q=0.9, */*;q=0.5' } });
  if (!res.ok) throw new Error(`GET ${url} returned ${res.status}`);
  return res.text();
};

function gitLoader(ref: string, cwd: string, prefix: string): Loader {
  return async (url) => {
    if (!url.startsWith('file:')) return httpLoader(url);
    const rel = posix.normalize(prefix + relative(cwd, fileURLToPath(url)).split('\\').join('/'));
    try {
      return (await exec('git', ['show', `${ref}:${rel}`], { cwd, maxBuffer: 256 * 1024 * 1024 })).stdout;
    } catch (err) {
      const msg = (err as { stderr?: string }).stderr?.trim() || (err as Error).message;
      throw new Error(`git show ${ref}:${rel} failed: ${msg}`);
    }
  };
}
