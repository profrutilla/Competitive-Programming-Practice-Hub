// Reads oj.uz pages. Pure functions over a parsed Document: no network, nothing remembered. Facts about the pages: OJUZ.md.
import { isPractice, roundOf } from './olympiads.js';

export const SITE = 'https://oj.uz';
export const FILES = 'https://static.oj.uz';
export const ALIAS = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

const tidy = (text) => (text ?? '').replace(/[\s\u00a0\u200b]+/g, ' ').trim();
const textOf = (el) => tidy(el?.textContent);
const wholeNumber = (s) => { const n = Number((s ?? '').replace(/[\s,]/g, '')); return Number.isSafeInteger(n) && n >= 0 ? n : 0; };

function pathOf(link) {
  try { const u = new URL(link.getAttribute('href') ?? '', SITE); return u.origin === SITE ? u.pathname : ''; } catch { return ''; }
}
function aliasOf(link) {
  const m = /^\/problem\/view\/([^/]+)\/?$/.exec(pathOf(link));
  return m && ALIAS.test(m[1]) ? m[1] : null;
}

/**
 * The signed-in name, or null when the page offers to sign in. Taking a signed-in page for a signed-out one would wipe all marks,
 * so a bar without "Sign in" counts as signed in even when it does not say who it is ('').
 */
export function accountOf(doc) {
  const name = (link) => {
    const m = /^\/profile\/([^/]+)\/?$/.exec(pathOf(link));
    try { return m && decodeURIComponent(m[1]); } catch { return m[1]; }
  };
  const inBar = [...doc.querySelectorAll('.login-bar a[href]')];
  const links = [...inBar, ...doc.querySelectorAll('header a[href], nav a[href], .navbar a[href]')];
  const found = inBar.map(name).find(Boolean);
  if (found) return found;
  if (links.some((a) => pathOf(a) === '/login')) return null;
  return links.map(name).find(Boolean) ?? (doc.querySelector('.login-bar') || links.some((a) => pathOf(a) === '/logout') ? '' : null);
}

/** "57 / 100" -> {score: 57, max: 100}, or null. The site writes other scores with two decimals ("57.50 / 100"). */
export function scoreOf(text) {
  const m = /^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/.exec(tidy(text));
  return m && Number(m[2]) > 0 ? { score: Math.min(Number(m[1]), Number(m[2])), max: Number(m[2]) } : null;
}

/** The rounds that /problems/source/SLUG links to, newest first, without practice sessions. `series`: see olympiads.js. */
export function parseRounds(doc, series) {
  const rounds = new Map();
  for (const a of doc.querySelectorAll('a[href]')) {
    const round = roundOf(/^\/problems\/source\/(\w+)\/?$/.exec(pathOf(a))?.[1] ?? '', series);
    if (round) rounds.set(round.id, round);
  }
  if (!rounds.size) throw new Error(`There is no round of ${series.title} on this page.`);
  return [...rounds.values()].sort((a, b) => b.year - a.year);
}

const TITLE_LINK = 'a[href*="/problem/view/"]';

/** The heading before a table, perhaps one or two boxes further up: {text, link}, or null. A box with a table of its own has its own heading (Singapore NOI 2019). */
function headingOf(table) {
  for (let el = table; el && el !== table.ownerDocument.body; el = el.parentElement) {
    for (let p = el.previousElementSibling; p && !p.querySelector('table'); p = p.previousElementSibling) {
      const head = p.matches('h1, h2, h3, h4, h5') ? p : p.querySelector('h3, h4, h5');
      const link = head?.querySelector('a[href*="/problems/source/"]');
      if (link || /\bday\b|practice/i.test(textOf(head))) return { text: textOf(head), link };
    }
    if (el.parentElement?.querySelectorAll('table').length > 1) break;
  }
  return null;
}

/** Adds the problems of one table to `tasks`, a map by alias. */
function readTable(table, { round, day, tasks }) {
  const heads = [...table.querySelectorAll('thead th, tr:first-child th')].map((th) => textOf(th).toLowerCase());
  const solvedAt = heads.findIndex((t) => /^solved/.test(t));
  for (const row of table.querySelectorAll('tr')) {
    const link = row.querySelector(TITLE_LINK);
    const alias = link && aliasOf(link);
    if (!alias || tasks.has(alias)) continue;
    const cells = [...row.children];
    const points = textOf(row.querySelector('.progressbar .text, [id$="__text"]'));
    const labels = [...row.querySelectorAll('.label')].map(textOf).filter(Boolean);
    tasks.set(alias, {
      id: `OJUZ-${alias}`, alias, name: textOf(link) || alias, round: round.id, year: round.year, day, labels,
      solvedBy: wholeNumber(textOf(solvedAt >= 0 ? cells[solvedAt] : cells.at(-1))),
      ...(scoreOf(points) ?? scoreOf(`${points} / 100`) ?? { score: null, max: 100 }),
    });
  }
}

/** The page of a series whose rounds have no days (APIO, JOI Final Round) also shows the problems of each: {round id: tasks}. */
export function parseShown(doc, rounds) {
  const shown = new Map();
  for (const table of doc.querySelectorAll('table')) {
    const head = table.querySelector(TITLE_LINK) && headingOf(table);
    const round = head?.link && rounds.find((r) => pathOf(head.link) === `/problems/source/${r.id}`);
    if (!round) continue;
    if (!shown.has(round.id)) shown.set(round.id, new Map());
    readTable(table, { round, day: '', tasks: shown.get(round.id) });
  }
  return Object.fromEntries([...shown].map(([id, tasks]) => [id, [...tasks.values()]]));
}

/**
 * The problems of one round = {id, year}, without the practice day. `score` is what the page shows: null when it shows none that can be read.
 * A round can be on the site without problems (Singapore NOI 2010); its page still says which round it is.
 */
export function parseRound(doc, round) {
  const tasks = new Map();
  let practice = false;
  for (const table of doc.querySelectorAll('table')) {
    if (!table.querySelector(TITLE_LINK)) continue;
    const day = headingOf(table)?.text ?? '';
    if (isPractice(day)) practice = true; else readTable(table, { round, day, tasks });
  }
  const here = doc.querySelector('link[rel="canonical"]');
  const empty = !doc.querySelector(TITLE_LINK) && here && pathOf(here) === `/problems/source/${round.id}`;
  if (!tasks.size && !practice && !empty) throw new Error('There are no problems on this page.');
  // Those without a heading go first, or they would seem to belong to the day before them.
  return [...tasks.values()].sort((a, b) => Boolean(a.day) - Boolean(b.day));
}

// The site is in English, or in Korean for who chose that.
const SOLVED = /^(solved problems|해결한 문제)$/i;
const UNSOLVED = /unsolved|해결하지 못한/i;

/** What a profile page lists: {solved: Set, tried: Set} of aliases. */
export function parseProfile(doc) {
  const found = { solved: new Set(), tried: new Set() };
  let panels = 0;
  for (const head of doc.querySelectorAll('.panel-heading, .panel-title, h2, h3, h4')) {
    const text = textOf(head);
    const kind = UNSOLVED.test(text) ? 'tried' : SOLVED.test(text.replace(/[\s:(\d)]+$/, '')) ? 'solved' : null;
    if (!kind) continue;
    panels++;
    const box = head.closest('.panel') ?? head.parentElement;
    for (const a of box.querySelectorAll(TITLE_LINK)) { const alias = aliasOf(a); if (alias) found[kind].add(alias); }
  }
  // Someone who has not submitted anything yet may have no lists, but the page still says "0" for them.
  const counts = [...doc.querySelectorAll('th + td')].map(textOf).filter((t) => /^\d+$/.test(t));
  if (!panels && !(counts.length && counts.every((n) => Number(n) === 0))) throw new Error('The profile page has no list of problems.');
  for (const a of found.solved) found.tried.delete(a);
  return found;
}

// ---- one problem ----

/** $..$ and $$..$$ (and \(..\), \[..\]) to the $$$ form that math.js draws. Text inside pre and code stays as it is. */
function convertMath(root) {
  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, 4);
  const nodes = [];
  while (walker.nextNode()) if (!walker.currentNode.parentElement?.closest('pre, code, script, style')) nodes.push(walker.currentNode);
  for (const n of nodes) {
    // "\$" inside maths is a dollar sign, not its end.
    n.data = n.data.replace(/\$\$((?:[^$\\]|\\[\s\S])+?)\$\$|\$((?:[^$\\]|\\[\s\S])+?)\$|\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\]/g, (all, block, inline, paren, bracket) => {
      const display = block ?? bracket;
      const mark = display === undefined ? '$'.repeat(3) : '$'.repeat(6);
      return mark + (display ?? inline ?? paren) + mark;
    });
  }
}

function absolute(value) {
  try { const u = new URL(value, SITE); return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null; } catch { return null; }
}
const onFiles = (url) => { try { const u = new URL(url); return u.origin === FILES || u.origin === SITE ? u.href : null; } catch { return null; } };

const TIME = /^(time limit|시간 제한)/i;
const MEMORY = /^(memory limit|메모리 제한)/i;
const limitIn = (doc, name) => {
  for (const table of doc.querySelectorAll('table')) {
    const heads = [...table.querySelectorAll('th')];
    const i = heads.findIndex((th) => name.test(textOf(th)));
    if (i < 0) continue;
    const row = heads[i].closest('tr');
    const next = heads[i].nextElementSibling;
    if (next?.matches('td')) return textOf(next);
    const below = [...table.querySelectorAll('tr')].filter((r) => r !== row && r.querySelector('td'))[0];
    if (below) return textOf(below.children[[...row.children].indexOf(heads[i])]);
  }
  return '';
};

// "grader.cpp", "stub.cpp" and, in JOI problems with two programs, "grader_anna.cpp".
const OFFICIAL = /^(\w+_)?(grader|stub|manager)(_\w+)?\.\w+$/i;

/** "/usr/bin/g++ .. -o nile nile.cpp nile.h stub.cpp" -> ["nile.cpp"] */
export function filesToHandIn(doc) {
  const names = new Set();
  // One table for each step: "Two steps" problems may compile a second file there.
  for (const table of doc.querySelectorAll('#view_compilation_commands table')) {
    const row = [...table.querySelectorAll('tr')].find((r) => /^c\+\+/i.test(textOf(r.children[0])) && /g\+\+ /.test(textOf(r)));
    const command = textOf(row?.children[1]);
    const sources = command.split(' ').filter((word) => /^[\w.+-]+\.(cpp|cc|cxx)$/.test(word) && !OFFICIAL.test(word));
    // "-o hunt hunt.cpp treasurehuntlib.cpp": the program has the name of the person's file, and the other one is a library.
    const main = sources.find((word) => word.replace(/\.\w+$/, '') === / -o (\S+)/.exec(command)?.[1]);
    for (const word of main ? [main] : sources) names.add(word);
  }
  return [...names];
}

/** The address of a PDF statement: the page shows it with <iframe src="..viewer.html?file=ADDRESS">. */
function pdfIn(doc) {
  const urls = [];
  for (const el of doc.querySelectorAll('#statement iframe[src], #statement a[href], #statement embed[src], #statement object[data]')) {
    const src = absolute(el.getAttribute('src') ?? el.getAttribute('href') ?? el.getAttribute('data'));
    const url = src && onFiles(new URL(src).searchParams.get('file') ?? src);
    if (url && /\.pdf$/i.test(new URL(url).pathname)) urls.push(url);
  }
  return urls.find((u) => /_en\.pdf$/i.test(u)) ?? urls[0] ?? null;
}

/** "N", "W[0] A[0]", "R[Q-1]": statements also show the format of the sample grader's input like this, which is no example. */
const isFormat = (text) => /[A-Za-z]\w*\[[^\]\s]+\]/.test(text) || (/^\s*[A-Z]([ \t]+[A-Z])*[ \t]*$/m.test(text) && !/(^|\s)\d+(\s|$)/.test(text));

/** Input/output examples written as <pre> in a statement: only when they come in clear pairs. */
function samplesIn(root) {
  const samples = [];
  const label = (pre) => {
    for (let el = pre; el && el !== root; el = el.parentElement) {
      let p = el.previousElementSibling;
      if (p?.tagName === 'BR') p = p.previousElementSibling;
      if (p) return textOf(p.matches('pre') ? null : p).toLowerCase();
    }
    return '';
  };
  // Several statements of JOI 2013 and 2014 are there only in Korean.
  const korean = (word) => new RegExp(`^((예제|예시|샘플)\\s*)?\\d*\\s*${word}(\\s*(예제|예시|샘플))?\\s*\\d*\\s*:?$`);
  const [INPUT, OUTPUT] = [korean('입력'), korean('출력')];
  let input = null;
  for (const pre of root.querySelectorAll('pre')) {
    const text = pre.textContent.replace(/\r\n/g, '\n').replace(/^\n/, '');
    const said = label(pre);
    if (/^(sample |example )?input\b/.test(said) || INPUT.test(said)) input = text;
    else if ((/^(sample |example )?output\b/.test(said) || OUTPUT.test(said)) && input !== null) {
      if (!isFormat(input) && !isFormat(text)) samples.push({ input, output: text });
      input = null;
    }
  }
  return samples;
}

export function parseProblem(doc, alias, now = Date.now()) {
  const box = doc.querySelector('#statement');
  const heading = doc.querySelector('h1');
  if (!heading) throw new Error('The problem page has no title.');
  const title = heading.cloneNode(true);
  const labels = [...new Set([...title.querySelectorAll('.label'), ...(heading.parentElement?.querySelectorAll('.label') ?? [])].map(textOf).filter(Boolean))];
  title.querySelectorAll('.label, small').forEach((n) => n.remove());
  const pdfUrl = pdfIn(doc);
  let html = '';
  let samples = [];
  if (box) {
    const copy = box.cloneNode(true);
    copy.querySelectorAll('script, style, canvas, button, iframe, .problem-statement-pdf').forEach((n) => n.remove());
    for (const img of copy.querySelectorAll('img')) { const src = absolute(img.getAttribute('src')); if (src) img.setAttribute('src', src); else img.remove(); }
    for (const a of copy.querySelectorAll('a[href]')) { const to = absolute(a.getAttribute('href')); if (to) a.setAttribute('href', to); else a.removeAttribute('href'); }
    samples = samplesIn(copy);
    // IOI03_reverse: the site prints this placeholder instead of the PDF.
    for (const p of copy.querySelectorAll('p')) if (/^\{\{viewpdf:[^}]*\}\}$/.test(textOf(p))) p.textContent = 'The rest of this statement is missing on oj.uz.';
    convertMath(copy);
    if (textOf(copy)) html = copy.innerHTML;
  }
  if (!html && !pdfUrl) throw new Error('The problem page has no statement.');
  const time = limitIn(doc, TIME);
  const memory = limitIn(doc, MEMORY);
  const ms = /([\d.]+)\s*(ms|s)/i.exec(time);
  const mb = /([\d.]+)\s*([kmg])i?b/i.exec(memory);
  const attachments = [];
  for (const a of doc.querySelectorAll('a[href*="/attachment/"]')) {
    const url = onFiles(absolute(a.getAttribute('href')));
    if (url && !attachments.some((x) => x.url === url)) attachments.push({ name: decodeURIComponent(new URL(url).pathname.split('/').pop()), url });
  }
  return {
    account: accountOf(doc),
    handIn: filesToHandIn(doc),
    attachments,
    pdfUrl,
    statement: {
      title: textOf(title) || alias, html, samples,
      // "Output Only" problems have no limits: the person's own program may take its time.
      timeLimit: time, timeLimitMs: ms ? Math.round(Number(ms[1]) * (/^s$/i.test(ms[2]) ? 1000 : 1)) : 10_000,
      memoryLimit: memory, memoryLimitMb: mb ? Math.max(1, Math.round(Number(mb[1]) * { k: 1 / 1024, m: 1, g: 1024 }[mb[2].toLowerCase()])) : 1024,
      labels, fetchedAt: now,
    },
  };
}

// ---- a submission, from the texts read in the person's own tab ----

/** `row` = {score, time, memory, language}, texts of the submission page. */
export function parseSubmission(id, { score = '', time = '', memory = '', language = '', compile = '' }, now = Date.now()) {
  const points = scoreOf(score);
  const failed = /compil\w* error/i.test(score);
  const ms = /([\d.]+)\s*ms/i.exec(time);
  const size = /([\d.]+)\s*([kmg])i?b/i.exec(memory);
  return {
    id, url: `${SITE}/submission/${id}`, createdAt: now, language: tidy(language), status: tidy(score) || 'Waiting', failedTest: null, passedTestCount: null,
    verdict: failed ? 'COMPILATION_ERROR' : !points ? null : points.score >= points.max ? 'OK' : points.score > 0 ? 'PARTIAL' : 'WRONG_ANSWER',
    score: points?.score ?? null, max: points?.max ?? 100,
    timeMs: ms ? Math.round(Number(ms[1])) : null,
    memoryBytes: size ? Math.round(Number(size[1]) * { k: 1024, m: 1024 ** 2, g: 1024 ** 3 }[size[2].toLowerCase()]) : null,
    compileOutput: failed ? compile.slice(0, 100_000) : '',
  };
}
