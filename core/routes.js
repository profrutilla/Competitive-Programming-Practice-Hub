// The app's API, without any HTTP: shared by the local server and the browser-only version.
import { HttpError } from './errors.js';
import { parseProblemKey } from './cf.js';
import { STATUSES, searchProblems, submissionUrl, suggest } from './recommend.js';

/** Returns a function that finds and runs the handler for one request, or throws HttpError. */
export function createDispatch(parts) {
  const routes = createRoutes(parts);
  return async ({ method, pathname, search = '', readBody }) => {
    const [, api, name, arg, ...rest] = pathname.split('/');
    const route = api === 'api' && !rest.length && Object.hasOwn(routes, name ?? '') ? routes[name] : null;
    if (!route || (arg !== undefined) !== Boolean(route.id)) throw new HttpError(404, 'Not found.');
    if (!Object.hasOwn(route, method)) throw new HttpError(405, 'Method not allowed.');
    const id = !route.id ? null : route.id === true ? problemId(arg) : route.id(arg);
    const query = new URLSearchParams(search);
    const body = method === 'GET' ? null : await readBody();
    return route[method]({ id, query, body });
  };
}

function problemId(text) {
  if (/^OJUZ-[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(text)) return text; // oj.uz names are case-sensitive
  const id = text.toUpperCase();
  if (!parseProblemKey(id) && !/^(\d{1,8}|CSES-[1-9]\d{0,7})$/.test(id)) throw new HttpError(400, 'That is not a problem id.');
  return id;
}

const bad = (message) => { throw new HttpError(400, message); };

function numberParam(query, name, { min = 0, max = 5000, fallback = null } = {}) {
  const text = query.get(name);
  if (text === null || text === '') return fallback;
  if (!/^\d{1,9}$/.test(text)) bad(`"${name}" must be a whole number.`);
  return Math.min(Math.max(Number(text), min), max);
}

const isText = (value, limit) => typeof value === 'string' && value.length <= limit;
const isRating = (v) => v === null || (Number.isInteger(v) && v >= 0 && v <= 5000);

const SETTING_CHECKS = {
  handle: (v) => typeof v === 'string' && /^[\w.-]{1,24}$/.test(v),
  std: (v) => typeof v === 'string' && /^(c|gnu)\+\+\d[\da-z]$/.test(v),
  minRating: isRating,
  maxRating: isRating,
  submitLanguage: (v) => typeof v === 'string' && /^[\x20-\x7e]{1,80}$/.test(v),
};

function settingsPatch(body, current) {
  const patch = {};
  for (const [key, valid] of Object.entries(SETTING_CHECKS)) {
    if (body[key] === undefined) continue;
    const value = key === 'handle' && typeof body[key] === 'string' ? body[key].trim() : body[key];
    if (!valid(value)) bad(`That is not a valid value for "${key}".`);
    patch[key] = value;
  }
  const { minRating, maxRating } = { ...current, ...patch };
  if (minRating !== null && maxRating !== null && minRating > maxRating) bad('The lowest rating is above the highest one.');
  return patch;
}

const FILE_NAME = /^[\w+-][\w.+-]{0,99}$/;

/** What only oj.uz statements have: a PDF, the starting code and the official grader. */
function packageFrom(b) {
  const more = {};
  const names = (v) => Array.isArray(v) && v.length <= 20 && v.every((n) => typeof n === 'string' && FILE_NAME.test(n));
  if (b.pdf !== undefined) more.pdf = isText(b.pdf, 60_000_000) && /^[A-Za-z0-9+/=]*$/.test(b.pdf) ? b.pdf : bad('The PDF is not in the right form.');
  if (b.starter !== undefined) more.starter = isText(b.starter, 1_000_000) ? b.starter : bad('The starting code is not text.');
  if (b.labels !== undefined) more.labels = Array.isArray(b.labels) && b.labels.every((l) => isText(l, 200)) ? [...b.labels] : bad('The labels are not in the right form.');
  if (b.handIn !== undefined) more.handIn = names(b.handIn) ? [...b.handIn] : bad('The file names are not in the right form.');
  if (b.fromPdf !== undefined) { // pdf-samples.js: which reader looked for examples in the PDF, how many it found and how many were unclear
    const count = (v) => Number.isSafeInteger(v) && v >= 0;
    const { reader, found, unclear } = b.fromPdf ?? {};
    more.fromPdf = count(reader) && count(found) && count(unclear) ? { reader, found, unclear } : bad('What was read from the PDF is not in the right form.');
  }
  if (b.attachmentError !== undefined) more.attachmentError = String(b.attachmentError).slice(0, 1000);
  if (b.attachments !== undefined) {
    const ok = Array.isArray(b.attachments) && b.attachments.every((a) => isText(a?.name, 300) && isText(a?.url, 1000) && /^https:\/\/(static\.)?oj\.uz\//.test(a.url));
    more.attachments = ok ? b.attachments.map(({ name, url }) => ({ name, url })) : bad('The attachments are not in the right form.');
  }
  if (b.grader !== undefined) more.grader = names(b.grader?.hand) ? { ...graderFrom(b.grader, b.grader.hand), hand: [...b.grader.hand] } : bad('The grader is not in the right form.');
  return more;
}

/** Files to compile together. `extra` names files that are added later. */
function graderFrom(g, extra = []) {
  const files = g !== null && typeof g?.files === 'object' && g.files !== null ? Object.entries(g.files) : [];
  const ok = files.length > 0 && files.length <= 100 && files.every(([name, text]) => FILE_NAME.test(name) && isText(text, 5_000_000))
    && Array.isArray(g.sources) && g.sources.length > 0 && g.sources.every((n) => extra.includes(n) || files.some(([name]) => name === n));
  if (!ok) bad('The grader is not in the right form.');
  return { files: Object.fromEntries(files), sources: [...g.sources] };
}

function statementFrom(b) {
  const count = (v) => Number.isFinite(v) && v >= 0;
  const ok = isText(b.title, 1000) && isText(b.html, Infinity) && isText(b.timeLimit, 200) && isText(b.memoryLimit, 200)
    && count(b.timeLimitMs) && count(b.memoryLimitMb) && Array.isArray(b.samples)
    && b.samples.every((s) => isText(s?.input, Infinity) && (s.output === null || isText(s.output, Infinity)));
  if (!ok) bad('That is not a complete problem statement.');
  return {
    title: b.title, timeLimit: b.timeLimit, timeLimitMs: b.timeLimitMs, memoryLimit: b.memoryLimit, memoryLimitMb: b.memoryLimitMb,
    html: b.html, samples: b.samples.map(({ input, output }) => ({ input, output })),
    fetchedAt: count(b.fetchedAt) ? b.fetchedAt : Date.now(),
    ...packageFrom(b),
  };
}

const CSES_STATUSES = ['solved', 'attempted', 'none'];

function csesListFrom(b) {
  const count = (v) => Number.isSafeInteger(v) && v >= 0;
  const task = (t) => /^[1-9]\d{0,7}$/.test(String(t?.taskId)) && Number.isInteger(t.taskId) && t.id === `CSES-${t.taskId}`
    && isText(t.name, 1000) && isText(t.section, 1000) && b.sections.includes(t.section)
    && count(t.solvedBy) && count(t.triedBy) && CSES_STATUSES.includes(t.status)
    && isText(t.url, 1000) && t.url.startsWith('https://cses.fi/');
  const ok = b !== null && typeof b === 'object' && (b.account === null || isText(b.account, 200))
    && Array.isArray(b.sections) && b.sections.length <= 500 && b.sections.every((s) => isText(s, 1000))
    && Array.isArray(b.tasks) && b.tasks.length <= 5000 && b.tasks.every(task);
  if (!ok) bad('That is not a complete CSES task list.');
  return {
    account: b.account,
    sections: [...b.sections],
    tasks: b.tasks.map(({ id, taskId, name, section, solvedBy, triedBy, status, url }) => ({
      id, taskId, name, section, solvedBy, triedBy, status, url,
    })),
    fetchedAt: Number.isFinite(b.fetchedAt) && b.fetchedAt >= 0 ? b.fetchedAt : Date.now(),
  };
}

const OJUZ_STATUSES = ['solved', 'partial', 'tried', 'none'];

/** An olympiad of public/js/ojuz/olympiads.js. */
const olympiadId = (text) => (/^[a-z]{2,20}$/.test(text) ? text : bad('That is not an olympiad.'));

function ojuzListFrom(b) {
  const count = (v) => Number.isSafeInteger(v) && v >= 0;
  const points = (v) => Number.isFinite(v) && v >= 0;
  const isRound = (r) => typeof r?.id === 'string' && /^[a-z]{2,20}\d{4,8}$/.test(r.id) && isText(r.name, 200) && count(r.year);
  const rounds = new Set(Array.isArray(b?.rounds) ? b.rounds.map((r) => r?.id) : []);
  const isTask = (t) => typeof t?.alias === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(t.alias) && t.id === `OJUZ-${t.alias}`
    && isText(t.name, 1000) && isText(t.day, 1000) && rounds.has(t.round) && count(t.year) && count(t.solvedBy) && OJUZ_STATUSES.includes(t.status)
    && (t.score === null || points(t.score)) && points(t.max) && t.max > 0 && Array.isArray(t.labels) && t.labels.every((l) => isText(l, 200));
  const ok = b !== null && typeof b === 'object' && (b.account === null || isText(b.account, 200))
    && Array.isArray(b.rounds) && b.rounds.length <= 200 && b.rounds.every(isRound)
    && Array.isArray(b.tasks) && b.tasks.length <= 5000 && b.tasks.every(isTask) && count(b.fetchedAt) && count(b.catalogueAt);
  if (!ok) bad('That is not a complete oj.uz problem list.');
  return {
    account: b.account, rounds: b.rounds.map(({ id, name, year }) => ({ id, name, year })), fetchedAt: b.fetchedAt, catalogueAt: b.catalogueAt,
    tasks: b.tasks.map(({ id, alias, name, round, year, day, labels, solvedBy, status, score, max }) => ({ id, alias, name, round, year, day, labels: [...labels], solvedBy, status, score, max })),
  };
}

function runRequest(b, settings) {
  if (typeof b.source !== 'string' || !b.source.trim()) bad('There is no code to run.');
  const std = b.std ?? settings.std;
  if (!SETTING_CHECKS.std(std)) bad('That is not a known C++ version.');
  const tests = b.tests ?? [];
  if (!Array.isArray(tests) || tests.length > 100
    || !tests.every((t) => typeof t?.input === 'string' && (t.expected == null || typeof t.expected === 'string'))) {
    bad('The tests are not in the right form.');
  }
  const limit = (value, fallback, min, max) => {
    if (value == null) return fallback;
    if (!Number.isFinite(value)) bad('The limits must be numbers.');
    return Math.min(Math.max(Math.round(value), min), max);
  };
  return {
    source: b.source,
    std,
    tests: tests.map((t) => (t.expected == null ? { input: t.input } : { input: t.input, expected: t.expected })),
    timeLimitMs: limit(b.timeLimitMs, 2000, 100, 60_000),
    memoryLimitMb: limit(b.memoryLimitMb, 256, 16, 4096),
    ...(b.grader != null && { grader: graderFrom(b.grader) }),
  };
}

const publicSubmission = (s) => ({
  id: s.id, verdict: s.verdict, passedTestCount: s.passedTestCount, timeMs: s.timeMs,
  memoryBytes: s.memoryBytes, language: s.language, createdAt: s.createdAt, url: submissionUrl(s),
});

/** Path name -> { METHOD: handler }. `id: true` marks routes that take a problem id; a function checks another kind of id. */
function createRoutes({ store, tracker, getRunner }) {
  const range = (query) => ({ min: numberParam(query, 'min'), max: numberParam(query, 'max'), tag: query.get('tag') ?? '' });

  return {
    state: { GET: () => tracker.state() },
    sync: {
      POST() {
        tracker.sync(true);
        return tracker.state();
      },
    },
    upsolve: { GET: () => ({ problems: tracker.getView().upsolve }) },
    suggest: {
      GET({ query }) {
        const { min, max, tag } = range(query);
        const { minRating, maxRating } = tracker.settings;
        // A range in the request replaces the saved one completely.
        const own = min !== null || max !== null;
        return suggest(tracker.getView(), {
          rating: tracker.rating,
          count: numberParam(query, 'count', { min: 1, max: 50, fallback: 10 }),
          min: own ? min : minRating,
          max: own ? max : maxRating,
          tag,
          seed: query.get('seed') || Math.random(),
        });
      },
    },
    problems: {
      GET({ query }) {
        const status = query.get('status') || 'all';
        if (!STATUSES.includes(status)) bad(`"status" must be one of ${STATUSES.join(', ')}.`);
        return searchProblems(tracker.getView(), {
          ...range(query),
          q: query.get('q') ?? '',
          status,
          page: numberParam(query, 'page', { min: 1, max: 1e6, fallback: 1 }),
        });
      },
    },
    tags: { GET: () => ({ tags: tracker.getView().tags }) },
    problem: {
      id: true,
      async GET({ id }) {
        const problem = tracker.getView().byId.get(id);
        if (!problem) throw new HttpError(404, `Problem ${id} is not in the list.`);
        const [statement, code] = await Promise.all([store.read(`statements/${id}`), store.read(`code/${id}`)]);
        return { problem, statement, code: code?.code ?? null, submissions: tracker.submissionsOf(id).map(publicSubmission) };
      },
    },
    statement: {
      id: true,
      GET: async ({ id }) => ({ statement: await store.read(`statements/${id}`) }),
      async PUT({ id, body }) {
        await store.write(`statements/${id}`, statementFrom(body));
        return { ok: true };
      },
    },
    code: {
      id: true,
      GET: async ({ id }) => ({ code: (await store.read(`code/${id}`))?.code ?? null }),
      async PUT({ id, body }) {
        if (typeof body.code !== 'string') bad('"code" must be text.');
        await store.write(`code/${id}`, { code: body.code });
        return { ok: true };
      },
    },
    cses: {
      GET: async () => ({ list: await store.read('cses') }),
      async PUT({ body }) {
        await store.write('cses', csesListFrom(body.list));
        return { ok: true };
      },
    },
    ojuz: {
      // One list for each olympiad that was opened. The key `ojuz` alone held version 2.5.0's list of the IOI; it is emptied once.
      id: olympiadId,
      GET: async ({ id }) => ({ list: await store.read(`ojuz-${id}`) }),
      async PUT({ id, body }) {
        await store.write(`ojuz-${id}`, ojuzListFrom(body.list));
        if (await store.read('ojuz')) await store.write('ojuz', null);
        return { ok: true };
      },
    },
    run: {
      async POST({ body }) {
        const request = runRequest(body, tracker.settings);
        return (await getRunner()).runCode(request);
      },
    },
    compiler: {
      async GET({ query }) {
        const r = await getRunner();
        if (query.get('refresh') === '1') r.resetCompilerCache();
        const found = await r.findCompiler();
        return { found: Boolean(found), name: found?.name, note: found?.note, path: found?.path ?? null, version: found?.version ?? null, bits: found?.bits ?? null };
      },
    },
    settings: {
      async PUT({ body }) {
        await tracker.updateSettings(settingsPatch(body, tracker.settings));
        return tracker.state();
      },
    },
    watch: {
      id: true,
      POST({ id }) {
        if (/^(CSES|OJUZ)-/.test(id)) bad('Only Codeforces problems can be watched.');
        tracker.watch(id);
        return { ok: true };
      },
    },
  };
}
