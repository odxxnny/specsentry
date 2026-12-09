import { diffSpecs, formatMarkdown, parseSpec, type Change, type Report, type Severity } from '../src/index.js';
import { createLocator } from '../src/locate.js';
import { EXAMPLES } from './examples.js';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const base = $<HTMLTextAreaElement>('base');
const head = $<HTMLTextAreaElement>('head');
const reportEl = $('report');
const verdict = $('verdict');
const status = $('status');
const shown = new Set<Severity>(['breaking', 'warning', 'info']);
let lastReport: Report | undefined;
let highlight: { base: Set<number>; head: Set<number> } = { base: new Set(), head: new Set() };

// ---------- editors with line numbers ----------
function renderGutter(ta: HTMLTextAreaElement, which: 'base' | 'head') {
  const g = $(`${which}-gutter`);
  const n = ta.value.split('\n').length;
  const hl = highlight[which];
  let html = '';
  for (let i = 1; i <= n; i++) html += hl.has(i) ? `<span class="hl">${i}</span>\n` : `${i}\n`;
  g.innerHTML = html;
  g.scrollTop = ta.scrollTop;
  $(`${which}-info`).textContent = `${n} lines`;
}
for (const [ta, which] of [[base, 'base'], [head, 'head']] as const) {
  ta.addEventListener('scroll', () => ($(`${which}-gutter`).scrollTop = ta.scrollTop));
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      ta.setRangeText('  ', ta.selectionStart, ta.selectionEnd, 'end');
      schedule();
    }
  });
  ta.addEventListener('input', schedule);
}

// ---------- diffing ----------
let timer: number | undefined;
function schedule() {
  window.clearTimeout(timer);
  timer = window.setTimeout(run, 250);
}

function run() {
  status.className = 'status';
  try {
    const t0 = performance.now();
    const report = diffSpecs(parseSpec(base.value, 'base'), parseSpec(head.value, 'head'));
    const ms = Math.max(1, Math.round(performance.now() - t0));
    lastReport = report;
    const lb = createLocator(base.value);
    const lh = createLocator(head.value);
    highlight = { base: new Set(), head: new Set() };
    for (const c of report.changes) {
      if (c.severity !== 'breaking') continue;
      const line = lh(c.pointer);
      if (line && /-(removed|became-optional)$/.test(c.rule) === false) highlight.head.add(line);
      else {
        const bl = lb(c.pointer);
        if (bl) highlight.base.add(bl);
      }
    }
    render(report, lh, lb);
    status.textContent = `Compared in ${ms} ms`;
  } catch (err) {
    lastReport = undefined;
    highlight = { base: new Set(), head: new Set() };
    status.className = 'status err';
    status.textContent = (err as Error).message;
    verdict.className = 'verdict';
    verdict.textContent = '';
    reportEl.innerHTML = '<p class="empty">Fix the spec above to see the report.</p>';
  }
  renderGutter(base, 'base');
  renderGutter(head, 'head');
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const fmtMsg = (c: Change) => {
  const m = c.operation && c.message.startsWith(`${c.operation}: `) ? c.message.slice(c.operation.length + 2) : c.message;
  return esc(m).replace(/`([^`]+)`/g, '<code>$1</code>');
};

function render(report: Report, lh: (p: string) => number | undefined, lb: (p: string) => number | undefined) {
  const s = report.summary;
  for (const k of ['breaking', 'warning', 'info'] as const) $(`n-${k}`).textContent = String(s[k]);
  if (s.total === 0) {
    verdict.className = 'verdict good';
    verdict.textContent = '✔ No changes detected.';
  } else if (s.breaking) {
    verdict.className = 'verdict bad';
    verdict.textContent = `✖ ${s.breaking} breaking change${s.breaking > 1 ? 's' : ''}: this release would break existing clients.`;
  } else {
    verdict.className = 'verdict good';
    verdict.textContent = '✔ No breaking changes. Safe to ship.';
  }
  const groups = new Map<string, Change[]>();
  for (const c of report.changes) {
    if (!shown.has(c.severity)) continue;
    const k = c.operation ?? '(document)';
    groups.set(k, [...(groups.get(k) ?? []), c]);
  }
  if (!groups.size) {
    reportEl.innerHTML = s.total ? '<p class="empty">All changes are filtered out.</p>' : '';
    return;
  }
  let html = '';
  for (const [op, items] of groups) {
    html += `<div class="group"><h3>${esc(op)}</h3>`;
    for (const c of items) {
      const hl = lh(c.pointer);
      const bl = lb(c.pointer);
      html += `<div class="item ${c.severity}" data-head="${hl ?? ''}" data-base="${bl ?? ''}" title="Click to jump to the spec"><span class="sev">${c.severity}</span><span class="msg">${fmtMsg(c)}<span class="rule">${c.rule}</span></span></div>`;
    }
    html += '</div>';
  }
  reportEl.innerHTML = html;
}

function jump(ta: HTMLTextAreaElement, line: number) {
  const lines = ta.value.split('\n');
  const start = lines.slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0);
  ta.focus();
  ta.setSelectionRange(start, start + (lines[line - 1]?.length ?? 0));
  const lh = parseFloat(getComputedStyle(ta).lineHeight) || 20;
  ta.scrollTop = Math.max(0, (line - 4) * lh);
}

reportEl.addEventListener('click', (e) => {
  const item = (e.target as HTMLElement).closest<HTMLElement>('.item');
  if (!item) return;
  const h = Number(item.dataset.head);
  const b = Number(item.dataset.base);
  const removed = /removed|became-optional/.test(item.querySelector('.rule')?.textContent ?? '');
  if (removed && b) jump(base, b);
  else if (h) jump(head, h);
  else if (b) jump(base, b);
});

$('filters').addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-sev]');
  if (!btn) return;
  const sev = btn.dataset.sev as Severity;
  if (shown.has(sev)) shown.delete(sev);
  else shown.add(sev);
  btn.classList.toggle('on', shown.has(sev));
  run();
});

// ---------- examples, swap, share ----------
const example = $<HTMLSelectElement>('example');
function loadExample(name: string) {
  const ex = EXAMPLES[name];
  if (!ex) return;
  [base.value, head.value] = ex;
  run();
}
example.addEventListener('change', () => {
  history.replaceState(null, '', location.pathname);
  loadExample(example.value);
});
$('swap').addEventListener('click', () => {
  [base.value, head.value] = [head.value, base.value];
  run();
});

async function compress(text: string): Promise<string> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
async function decompress(data: string): Promise<string> {
  const bin = atob(data.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Response(stream).text();
}

$('share').addEventListener('click', async () => {
  const payload = await compress(JSON.stringify([base.value, head.value]));
  const url = `${location.origin}${location.pathname}#s=${payload}`;
  history.replaceState(null, '', url);
  await navigator.clipboard?.writeText(url).catch(() => undefined);
  status.className = 'status';
  status.textContent = 'Share link copied (the specs live in the URL; nothing is uploaded).';
});

$('copy-md').addEventListener('click', async () => {
  if (!lastReport) return;
  await navigator.clipboard?.writeText(formatMarkdown(lastReport)).catch(() => undefined);
  status.className = 'status';
  status.textContent = 'Markdown report copied. Paste it into a PR comment.';
});

// ---------- boot ----------
(async () => {
  const m = /#s=([\w-]+)/.exec(location.hash);
  if (m) {
    try {
      const [b, h] = JSON.parse(await decompress(m[1]!)) as [string, string];
      base.value = b;
      head.value = h;
      run();
      return;
    } catch {
      status.textContent = 'Could not read the shared link; showing an example instead.';
    }
  }
  loadExample('petstore');
})();
