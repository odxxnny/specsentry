import { createRequire } from 'node:module';

// dist/cli/version.js -> ../../package.json (always shipped by npm), so the version has one source of truth.
const require = createRequire(import.meta.url);
export const VERSION: string = (require('../../package.json') as { version: string }).version;
