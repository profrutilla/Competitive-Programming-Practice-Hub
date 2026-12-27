// Reads CSES pages. Pure functions over a parsed Document: no network, nothing remembered.
// The signed-in parts of the pages are known from memory only, so nothing counts as solved unless the page clearly says so.
const SITE = 'https://cses.fi';
const taskUrl = (id) => `${SITE}/problemset/task/${id}`;

const tidy = (text) => (text ?? '').replace(/[\s\u00a0\u200b]+/g, ' ').trim();
const textOf = (el) => tidy(el?.textContent);

/** Text of a link without the icon inside it. */
function linkText(link) {
  const copy = link.cloneNode(true);
  copy.querySelectorAll('.task-score').forEach((n) => n.remove());
  return textOf(copy);
}

/** An absolute http(s) URL, https for CSES itself, or null. */
function absolute(value, base = SITE) {
  try {
    const url = new URL(value, base);
    if (url.hostname === 'cses.fi') url.protocol = 'https:';
    return /^https?:$/.test(url.protocol) ? url.href : null;
  } catch { return null; }
}

function idIn(link, kind) {
  const url = absolute(link.getAttribute('href') ?? '');
  const m = url && new URL(url).origin === SITE && new RegExp(`^/problemset/${kind}/([1-9]\\d{0,7})/?$`).exec(new URL(url).pathname);
  return m ? Number(m[1]) : null;
}

/** The signed-in name, or null when the page shows the login link (or no account at all). */
export function accountOf(doc) {
  const links = [...doc.querySelectorAll('a.account')];
  const guest = (a) => /\/(login|register)\b/i.test(a.getAttribute('href') ?? '') || /^(log ?in|sign ?in|register)$/i.test(textOf(a));
  if (links.some(guest)) return null;
  const name = links.map(textOf).find(Boolean) ?? textOf(doc.querySelector('.header a[href^="/user/"]'));
  return name || (doc.querySelector('.header a[href^="/logout"]') ? 'Signed in' : null);
}

// What the icon next to a task or a submission says. "full" only counts when nothing else contradicts it.
const ICONS = ['system-err', 'compile-err', 'pending', 'skipped', 'partial', 'zero', 'full'];
const iconOf = (el) => ICONS.find((c) => el?.classList.contains(c)) ?? null;
const TASK_STATUS = { full: 'solved', zero: 'attempted', partial: 'attempted', pending: 'attempted', 'compile-err': 'attempted', 'system-err': 'attempted' };

function sectionOf(list) {
  for (let el = list.previousElementSibling; el; el = el.previousElementSibling) {
    if (/^H[1-6]$/.test(el.tagName)) return textOf(el) || 'Other';
  }
  return 'Other';
}

export function parseList(doc, now = Date.now()) {
  const sections = new Set();
  const tasks = new Map();
  for (const list of doc.querySelectorAll('ul.task-list')) {
    const section = sectionOf(list);
    for (const item of list.querySelectorAll('li')) {
      const link = [...item.querySelectorAll('a[href]')].find((a) => idIn(a, 'task'));
      if (!link) continue;
      const taskId = idIn(link, 'task');
      if (tasks.has(taskId)) continue;
      const [, solved, tried] = /([\d\s,.]*\d)\s*\/\s*(\d[\d\s,.]*)/.exec(textOf(item.querySelector('.detail'))) ?? [];
      const number = (s) => Number((s ?? '').replace(/\D/g, ''));
      sections.add(section);
      tasks.set(taskId, {
        id: `CSES-${taskId}`, taskId, name: linkText(link) || `Task ${taskId}`, section,
        solvedBy: number(solved), triedBy: number(tried),
        status: TASK_STATUS[iconOf(item.querySelector('.task-score'))] ?? 'none',
        url: taskUrl(taskId),
      });
    }
  }
  if (!tasks.size) throw new Error('There are no tasks on this page.');
  // Marks are only shown to someone who is signed in, also if the header looks different from what we know.
  const marked = [...tasks.values()].some((t) => t.status !== 'none');
  return { account: accountOf(doc) ?? (marked ? 'Signed in' : null), sections: [...sections], tasks: [...tasks.values()], fetchedAt: now };
}

// ---- one task ----

function limitText(doc, name) {
  for (const li of doc.querySelectorAll('.task-constraints li')) {
    const m = new RegExp(`^${name} limit\\s*:?\\s*(.+)$`, 'i').exec(textOf(li));
    if (m) return m[1];
  }
  return '';
}

function limitNumber(text, units, fallback) {
  const m = /(\d+(?:[.,]\d+)?)\s*([a-z]*)/i.exec(text);
  if (!m) return fallback;
  return Math.round(Number(m[1].replace(',', '.')) * (units[m[2].toLowerCase()] ?? units['']));
}
const timeLimitMs = (text) => limitNumber(text, { '': 1000, ms: 1 }, 1000);
const memoryLimitMb = (text) => Math.max(1, limitNumber(text, { '': 1, kb: 1 / 1024, gb: 1024 }, 512));

function preText(pre) {
  const copy = pre.cloneNode(true);
  copy.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
  const text = copy.textContent.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ');
  return !text || text.endsWith('\n') ? text : `${text}\n`;
}

const LABEL = (word) => new RegExp(`^(?:(?:sample|example) )?${word}(?: \\d+)?\\s*:?$`, 'i');
const isLabel = (el, word) => Boolean(el) && /^(P|DIV|H[1-6])$/.test(el.tagName) && LABEL(word).test(textOf(el));

/** Takes "Input: <pre> Output: <pre>" groups out of the statement. A lone <pre> (an interactive dialogue) stays. */
function takeSamples(root) {
  const samples = [];
  for (const input of root.querySelectorAll('pre')) {
    const before = input.previousElementSibling;
    const between = input.nextElementSibling;
    const output = between?.nextElementSibling;
    if (!isLabel(before, 'input') || !isLabel(between, 'output') || output?.tagName !== 'PRE') continue;
    samples.push({ input: preText(input), output: preText(output) });
    for (const el of [before, input, between, output]) el.remove();
  }
  if (samples.length) {
    for (const heading of root.querySelectorAll('h1, h2, h3, h4')) {
      if (/^examples?( \d+)?\s*:?$/i.test(textOf(heading)) && nothingUnder(heading)) heading.remove();
    }
  }
  return samples;
}

function nothingUnder(heading) {
  for (let n = heading.nextSibling; n; n = n.nextSibling) {
    if (n.nodeType === 1 && /^H[1-6]$/.test(n.tagName)) return true;
    if (textOf(n) && n.nodeType !== 8) return false;
    if (n.nodeType === 1 && (n.tagName === 'IMG' || n.querySelector('img'))) return false;
  }
  return true;
}

function clean(root, base) {
  root.querySelectorAll('script, style, link, meta, base, iframe, object, embed, form, input, button').forEach((n) => n.remove());
  for (const el of root.querySelectorAll('*')) {
    for (const { name, value } of [...el.attributes]) {
      if (/^on|^(srcset|srcdoc|style)$/i.test(name)) el.removeAttribute(name);
      else if (/^(src|href|xlink:href)$/i.test(name)) {
        const url = value.trim().startsWith('#') ? null : absolute(value, base);
        if (url) el.setAttribute(name, url); else el.removeAttribute(name);
      }
    }
  }
}

const MATH = '.math, .math-inline, .math-display';

/**
 * Rewrites the maths to the $$$ form that math.js looks for. That one searches single text nodes for "$$$", so every
 * dollar sign that is only text gets an element of its own: then it can never start, end or stretch a formula.
 */
function rewriteMath(root) {
  const doc = root.ownerDocument;
  const texts = [];
  const walker = doc.createTreeWalker(root, 4 /* text nodes */);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.data.includes('$') && !node.parentElement.closest(`pre, code, ${MATH}`)) texts.push(node);
  }
  for (const node of texts) {
    node.replaceWith(...node.data.split(/(\$)/).filter(Boolean).map((part) => {
      if (part !== '$') return part;
      const span = doc.createElement('span');
      span.textContent = '$';
      return span;
    }));
  }

  for (const el of root.querySelectorAll(MATH)) {
    if (el.parentElement.closest(MATH)) continue;
    const source = el.querySelector('annotation[encoding="application/x-tex"]') ?? el;
    let tex = source.textContent.trim();
    if (!tex || el.closest('pre, code')) { // math.js leaves these alone
      el.replaceWith(tex);
      continue;
    }
    // Spaces keep a dollar sign inside the TeX (\$ or \text{$x$}) apart from the marks around it.
    tex = tex.replace(/\$(?=\$)/g, '$ ').replace(/^\$/, ' $').replace(/[$\\]$/, '$& ');
    const mark = el.classList.contains('math-display') ? '$$$$$$' : '$$$';
    el.replaceWith(mark + tex + mark);
  }
}

const ICON_VERDICT = { full: 'OK', 'compile-err': 'COMPILATION_ERROR', zero: 'REJECTED', partial: 'REJECTED', skipped: 'REJECTED', 'system-err': 'REJECTED' };
const ICON_STATUS = { pending: 'PENDING', 'compile-err': 'COMPILE ERROR', 'system-err': 'SYSTEM ERROR', skipped: 'SKIPPED' };

const submission = (id, more) => ({
  id, verdict: null, createdAt: null, language: '', timeMs: null, memoryBytes: null, failedTest: null,
  status: '', compileOutput: '', url: `${SITE}/problemset/result/${id}/`, ...more,
});

/** The person's own submissions from the sidebar, newest first. The icon does not tell why one failed, so that is 'REJECTED'. */
function sidebarSubmissions(doc) {
  const found = new Map();
  for (const link of doc.querySelectorAll('.sidebar a[href]')) {
    const id = idIn(link, 'result');
    if (!id || found.has(id)) continue;
    const icon = iconOf(link.querySelector('.task-score'));
    const verdict = ICON_VERDICT[icon] ?? null;
    found.set(id, submission(id, { verdict, createdAt: parseTime(textOf(link)), status: ICON_STATUS[icon] ?? (verdict ? 'READY' : '') }));
  }
  return [...found.values()].sort((a, b) => b.id - a.id);
}

export function parseTask(doc, now = Date.now()) {
  const original = doc.querySelector('.content .md') ?? doc.querySelector('.md');
  if (!original) throw new Error('There is no problem statement on this page.');
  const root = original.cloneNode(true);
  clean(root, `${SITE}/problemset/task/`);
  const samples = takeSamples(root);
  rewriteMath(root);
  const timeLimit = limitText(doc, 'time');
  const memoryLimit = limitText(doc, 'memory');
  return {
    statement: {
      title: textOf(doc.querySelector('.title-block h1')) || tidy(doc.title).replace(/^CSES - /, ''),
      timeLimit, timeLimitMs: timeLimitMs(timeLimit),
      memoryLimit, memoryLimitMb: memoryLimitMb(memoryLimit),
      html: root.innerHTML.trim(), samples, fetchedAt: now,
    },
    submissions: sidebarSubmissions(doc),
    account: accountOf(doc),
  };
}

// ---- one submission ----

/** "2024-11-05 13:58:58 +0200" -> ms. Without an offset the time is taken as Finnish time, where CSES runs. */
function parseTime(text) {
  const m = /(\d{4})-(\d\d)-(\d\d)[ T](\d\d):(\d\d)(?::(\d\d))?(?:\s*([+-])(\d\d):?(\d\d))?/.exec(text);
  if (!m) return null;
  const local = Date.UTC(m[1], m[2] - 1, m[3], m[4], m[5], m[6] ?? 0);
  if (m[7]) return local - (m[7] === '-' ? -1 : 1) * (Number(m[8]) * 60 + Number(m[9])) * 60_000;
  const guess = local - finnishOffset(local);
  return local - finnishOffset(guess);
}

function finnishOffset(ms) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Helsinki', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
  }).formatToParts(ms);
  const p = Object.fromEntries(parts.map(({ type, value }) => [type, Number(value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(ms / 60_000) * 60_000;
}

const VERDICTS = [
  [/^ACCEPTED$/, 'OK'],
  [/^WRONG ANSWER\b/, 'WRONG_ANSWER'],
  [/^TIME LIMIT EXCEEDED\b/, 'TIME_LIMIT_EXCEEDED'],
  [/^MEMORY LIMIT EXCEEDED\b/, 'MEMORY_LIMIT_EXCEEDED'],
  [/^OUTPUT LIMIT EXCEEDED\b/, 'OUTPUT_LIMIT_EXCEEDED'],
  [/^RUNTIME ERROR\b/, 'RUNTIME_ERROR'],
  [/^COMPIL(E|ATION) ERROR\b/, 'COMPILATION_ERROR'],
];
const VERDICT_CLASSES = {
  ac: 'OK', wa: 'WRONG_ANSWER', tle: 'TIME_LIMIT_EXCEEDED', mle: 'MEMORY_LIMIT_EXCEEDED', ole: 'OUTPUT_LIMIT_EXCEEDED', rte: 'RUNTIME_ERROR',
};
const verdictOf = (text) => VERDICTS.find(([re]) => re.test(text.toUpperCase()))?.[1] ?? null;

/** [{ number, verdict, timeMs }] from the "Test results" table. */
function testRows(doc) {
  const tests = [];
  for (const cell of doc.querySelectorAll('td.verdict')) {
    const row = cell.closest('tr');
    const cells = [...row.cells].map(textOf);
    const number = /^#?\s*(\d+)$/.exec(cells[0])?.[1];
    if (!number) continue;
    const time = cells.map((c) => /^[^\d\w]*(\d+(?:\.\d+)?)\s*(m?s)$/.exec(c)).find(Boolean);
    const text = textOf(cell);
    tests.push({
      number: Number(number),
      // The class decides only when there is no text: a wording we do not know is not "accepted".
      verdict: text ? verdictOf(text) : VERDICT_CLASSES[Object.keys(VERDICT_CLASSES).find((c) => cell.classList.contains(c))] ?? null,
      timeMs: time ? Math.round(Number(time[1]) * (time[2] === 's' ? 1000 : 1)) : null,
    });
  }
  return tests;
}

/** The caption or short line above a <pre>. */
function labelOf(pre) {
  for (let el = pre; el && !el.matches('body, .content'); el = el.parentElement) {
    if (el.tagName === 'TABLE' && el.caption) return textOf(el.caption);
    const before = el.previousElementSibling;
    if (before) return textOf(before).slice(0, 80);
  }
  return '';
}

function compilerOutput(doc) {
  const pres = [...doc.querySelectorAll('pre')];
  const labelled = pres.find((pre) => /compil/i.test(labelOf(pre)));
  // Without a label, only something that reads like compiler messages: the page may also show the source code.
  const pre = labelled ?? pres.find((p) => !/\b(code|source)\b/i.test(labelOf(p)) && !p.matches('.prettyprint, .linenums')
    && /\b(error|undefined reference|ld returned)\b/i.test(p.textContent));
  return pre ? preText(pre).trim() : '';
}

export function parseResult(doc, id) {
  const rows = new Map();
  for (const row of doc.querySelectorAll('table.summary-table tr')) {
    if (row.cells.length >= 2) rows.set(textOf(row.cells[0]).replace(/\s*:$/, '').toLowerCase(), row.cells[1]);
  }
  const statusEl = doc.querySelector('#status') ?? rows.get('status');
  if (!statusEl && !rows.has('result')) throw new Error('There is no submission on this page.');

  const status = textOf(statusEl);
  const result = textOf(rows.get('result'));
  const tests = testRows(doc);
  const failed = tests.find((t) => t.verdict && t.verdict !== 'OK');
  const times = tests.map((t) => t.timeMs).filter((t) => t !== null);
  const verdict = finalVerdict({ status: status.toUpperCase(), result, icon: iconOf(rows.get('result')?.querySelector('.task-score')), tests, failed });
  return submission(Number(id), {
    verdict,
    createdAt: parseTime(textOf(rows.get('submission time'))),
    language: textOf(rows.get('language')),
    timeMs: times.length ? Math.max(...times) : null,
    failedTest: (tests.find((t) => t.verdict === verdict && verdict !== 'OK') ?? failed)?.number ?? null,
    status,
    compileOutput: verdict === 'COMPILATION_ERROR' ? compilerOutput(doc) : '',
  });
}

/** null while the judge is still busy. */
function finalVerdict({ status, result, icon, tests, failed }) {
  if (verdictOf(status) === 'COMPILATION_ERROR') return 'COMPILATION_ERROR';
  if (/\b(ERROR|FAILED|CANCELL?ED)\b/.test(status)) return 'REJECTED'; // the judge itself failed; `status` has the words
  if (status && status !== 'READY') return null;
  const verdict = verdictOf(result);
  if (verdict && verdict !== 'OK') return verdict;
  if (failed) return failed.verdict;
  if (verdict) return verdict;
  if (icon === 'pending' || (!result && !icon)) return null;
  // Finished with words we do not know: accepted only if the icon and every test say so.
  return icon === 'full' && tests.length && tests.every((t) => t.verdict === 'OK') ? 'OK' : 'REJECTED';
}
