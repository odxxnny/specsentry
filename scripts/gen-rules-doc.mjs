// Regenerates docs/rules.md from the rule catalog. CI fails if it is stale (see test/docs.test.ts).
import { writeFileSync } from 'node:fs';
import { renderRulesDoc } from './rules-doc.mjs';

writeFileSync('docs/rules.md', await renderRulesDoc());
console.log('wrote docs/rules.md');
