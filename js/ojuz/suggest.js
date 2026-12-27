// Which problems of an olympiad to do next. oj.uz has no ratings: many solvers means an easier problem.
const MAX_STARTED = 3;
const MAX_PER_ROUND = 2;

/** Small seeded generator, the same one as in server/recommend.js. */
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

const outputOnly = (t) => t.labels.some((l) => /output only/i.test(l));

function reasonFor(t) {
  if (t.status === 'partial') return `You have ${t.score} of ${t.max} points here.`;
  if (t.status === 'tried') return 'You tried this one before, without points so far.';
  return t.solvedBy === 0 ? 'Nobody has solved it yet.' : t.solvedBy === 1 ? 'Solved by 1 person.' : `Solved by ${t.solvedBy.toLocaleString('en-US')} people.`;
}

/** Problems with points missing first (most points first), then untried ones that many have solved. The same seed gives the same list. */
export function suggestProblems(list, { count = 5, seed = Math.random() } = {}) {
  const next = random(seed);
  const open = list.tasks.map((t) => ({ t, ease: Math.log(t.solvedBy + 1) + next() * 0.4 })).filter(({ t }) => t.status !== 'solved' && !outputOnly(t));
  const started = open.filter(({ t }) => t.status !== 'none')
    .sort((a, b) => (b.t.score ?? 0) / b.t.max - (a.t.score ?? 0) / a.t.max || b.ease - a.ease);
  const fresh = open.filter(({ t }) => t.status === 'none').sort((a, b) => b.ease - a.ease);
  const perRound = new Map();
  const varied = fresh.filter(({ t }) => {
    perRound.set(t.round, (perRound.get(t.round) ?? 0) + 1);
    return perRound.get(t.round) <= MAX_PER_ROUND;
  });
  // What the two limits left out fills the list when little else is left.
  const order = [...started.slice(0, MAX_STARTED), ...varied, ...fresh.filter((x) => !varied.includes(x)), ...started.slice(MAX_STARTED)];
  const picked = order.slice(0, count).map(({ t }) => t);
  return picked.map((t) => ({ ...t, reason: reasonFor(t) }));
}
