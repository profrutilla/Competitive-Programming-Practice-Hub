// Pure functions over the problem catalogue and the person's submissions.
import { isFinal } from './cf.js';

const GYM_START = 100_000;
const area = (contestId) => (contestId >= GYM_START ? 'gym' : 'contest');
export const submissionUrl = (s) => `https://codeforces.com/${area(s.contestId)}/${s.contestId}/submission/${s.id}`;
const problemUrl = (p) => (p.contestId >= GYM_START
  ? `https://codeforces.com/gym/${p.contestId}/problem/${p.index}`
  : `https://codeforces.com/problemset/problem/${p.contestId}/${p.index}`);

const idOf = (p) => `${p.contestId}${p.index}`;
const byIndex = new Intl.Collator('en', { numeric: true }).compare;
const newestFirst = (a, b) => b.contestId - a.contestId || byIndex(a.index, b.index);

/** Combines everything known into Problem objects. */
export function buildView({ catalogue, submissions, ratedContests }) {
  const solvedIds = new Set();
  const solvedNames = new Set();
  const attemptedIds = new Set();
  const judgedIds = new Set(); // attempts that compiled
  const raw = new Map(catalogue.map((p) => [idOf(p), p]));

  for (const s of submissions) {
    const id = idOf(s);
    // Shared Div. 1 / Div. 2 problems are listed under only one of the two contests.
    if (!raw.has(id)) raw.set(id, { ...s, solvedCount: null });
    if (s.verdict === 'OK') {
      solvedIds.add(id);
      solvedNames.add(s.name);
    } else if (isFinal(s)) {
      attemptedIds.add(id);
      if (s.verdict !== 'COMPILATION_ERROR') judgedIds.add(id);
    }
  }

  const problems = [...raw.values()].map((p) => {
    const id = idOf(p);
    return {
      id,
      contestId: p.contestId,
      index: p.index,
      name: p.name,
      rating: p.rating,
      tags: p.tags,
      solved: solvedIds.has(id) || solvedNames.has(p.name),
      attempted: attemptedIds.has(id),
      url: problemUrl(p),
      solvedCount: p.solvedCount,
    };
  }).sort(newestFirst);

  const rated = new Set(ratedContests);
  // A lone compilation error elsewhere does not make a problem part of the upsolve list.
  const upsolve = problems
    .filter((p) => !p.solved && (rated.has(p.contestId) || judgedIds.has(p.id)))
    .sort((a, b) => (a.rating ?? Infinity) - (b.rating ?? Infinity) || newestFirst(a, b));

  return {
    problems,
    byId: new Map(problems.map((p) => [p.id, p])),
    upsolve,
    acceptance: acceptance(submissions),
    tags: [...new Set(problems.flatMap((p) => p.tags))].sort(),
    stats: {
      solved: solvedIds.size,
      attemptedUnsolved: problems.filter((p) => p.attempted && !p.solved).length,
      upsolve: upsolve.length,
    },
  };
}

const STATUS = {
  all: () => true,
  solved: (p) => p.solved,
  unsolved: (p) => !p.solved,
  attempted: (p) => p.attempted && !p.solved,
};
export const STATUSES = Object.keys(STATUS);

const inRange = (p, min, max) => (min == null && max == null)
  || (p.rating != null && p.rating >= (min ?? 0) && p.rating <= (max ?? Infinity));

export function searchProblems(view, { q = '', min = null, max = null, tag = '', status = 'all', page = 1, pageSize = 50 }) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const wanted = words.join('').toUpperCase();
  const found = view.problems.filter((p) => {
    if (!STATUS[status](p) || !inRange(p, min, max) || (tag && !p.tags.includes(tag))) return false;
    if (!words.length || p.id === wanted) return true;
    const haystack = `${p.id} ${p.name}`.toLowerCase();
    return words.every((w) => haystack.includes(w));
  });
  const exact = wanted ? found.findIndex((p) => p.id === wanted) : -1;
  if (exact > 0) found.unshift(...found.splice(exact, 1));
  return {
    problems: found.slice((page - 1) * pageSize, page * pageSize),
    total: found.length,
    page,
    pages: Math.max(1, Math.ceil(found.length / pageSize)),
  };
}

const LOWEST = 800;
const HIGHEST = 3500;
const round100 = (n) => Math.round(n / 100) * 100;

/** Default window around the person's rating; `min` and `max` override either end. */
export function targetWindow(rating, min = null, max = null) {
  let lo = LOWEST;
  let hi = 1000;
  if (rating != null) {
    lo = Math.min(Math.max(round100(rating - 100), LOWEST), HIGHEST - 200);
    hi = Math.min(Math.max(round100(rating + 300), lo + 200), HIGHEST);
  }
  if (min != null && max != null) return { min: Math.min(min, max), max: Math.max(min, max) };
  if (min != null) return { min, max: Math.max(hi, min + 200) };
  if (max != null) return { min: Math.min(lo, max), max };
  return { min: lo, max: hi };
}

/** Small seeded generator (mulberry32 over an FNV-1a hash of the seed). */
function random(seed) {
  let h = 2166136261;
  for (const c of String(seed)) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Share of judged submissions that were accepted, overall and per tag. This says more than
 * solved / attempted problems, because most people keep at a problem until it passes.
 */
function acceptance(submissions) {
  const judged = submissions.filter((s) => isFinal(s) && s.verdict !== 'COMPILATION_ERROR');
  const overall = judged.length ? judged.filter((s) => s.verdict === 'OK').length / judged.length : 0.5;
  const tags = new Map();
  for (const s of judged) {
    for (const tag of s.tags) {
      const t = tags.get(tag) ?? { tag, tries: 0, accepted: 0 };
      t.tries++;
      if (s.verdict === 'OK') t.accepted++;
      tags.set(tag, t);
    }
  }
  // Pulled towards the overall rate, so that a few unlucky tries do not count for much.
  for (const t of tags.values()) t.rate = (t.accepted + overall * 5) / (t.tries + 5);
  return { overall, tags };
}

/** Never says anything about the topic, not even that it is a weak or a new one: that would give away how to solve the problem. */
function reasonFor(p, popular, recent, rating) {
  if (p.attempted) return 'You tried this one before and have not solved it yet.';
  if (recent && popular) return 'A recent problem that many people have solved.';
  if (popular) return 'A popular problem that many people have solved.';
  if (rating != null && p.rating > rating) return 'A step above your current rating.';
  return recent ? 'A recent problem at your level.' : 'A good fit for your level.';
}

export function suggest(view, { rating = null, count = 10, min = null, max = null, tag = '', seed }) {
  const target = targetWindow(rating, min, max);
  const pool = view.problems.filter((p) => !p.solved && p.rating != null
    && p.rating >= target.min && p.rating <= target.max
    && !p.tags.includes('*special') && (!tag || p.tags.includes(tag)));

  const { overall, tags } = view.acceptance;
  const next = random(seed);
  const newest = view.problems.find((p) => p.contestId < GYM_START)?.contestId ?? 1;
  const mostSolved = pool.reduce((m, p) => Math.max(m, p.solvedCount ?? 0), 1);

  const scored = pool.map((p) => {
    let weak = null;
    let fresh = false;
    for (const t of p.tags) {
      const r = tags.get(t);
      if (!r) fresh = true;
      else if (r.tries >= 8 && r.rate < overall - 0.05 && (!weak || r.rate < weak.rate)) weak = r;
    }
    const popularity = Math.log1p(p.solvedCount ?? 0) / Math.log1p(mostSolved);
    const recency = p.contestId / newest;
    const score = 1.5 * popularity
      + 1.2 * recency
      + (weak ? 0.2 + 2 * (overall - weak.rate) : 0)
      + (fresh ? 0.25 : 0)
      - (p.attempted ? 0.8 : 0)
      + 0.9 * next();
    return { p, score, reason: reasonFor(p, popularity > 0.85, recency > 0.85, rating) };
  });

  // Take the best each time, marking down tags that the list already has.
  const picked = [];
  const used = new Map();
  const names = new Set();
  while (picked.length < count) {
    let best = null;
    let bestScore = -Infinity;
    for (const c of scored) {
      if (names.has(c.p.name)) continue;
      const repeats = c.p.tags.reduce((n, t) => n + (used.get(t) ?? 0), 0) / Math.max(1, c.p.tags.length);
      const score = c.score - 0.35 * repeats;
      if (score > bestScore) { best = c; bestScore = score; }
    }
    if (!best) break;
    names.add(best.p.name);
    for (const t of best.p.tags) used.set(t, (used.get(t) ?? 0) + 1);
    picked.push({ ...best.p, reason: best.reason });
  }
  return { target, problems: picked };
}
