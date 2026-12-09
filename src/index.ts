export { diffSpecs, hasFailures, type DiffOptions } from './diff/index.js';
export { parseSpec, assertOpenAPI, SpecError } from './load.js';
export { parseConfig, applyConfig, globToRegExp, ConfigError, type Config, type FailOn, type IgnoreEntry } from './config.js';
export { RULES, RULES_BY_ID, type RuleInfo, type RuleId } from './rules.js';
export { format, formatText, formatJson, formatMarkdown, formatGithub, FORMATS, type Format, type FormatOptions } from './format/index.js';
export type { Change, Report, Severity, Summary, OpenAPIDocument } from './model.js';
