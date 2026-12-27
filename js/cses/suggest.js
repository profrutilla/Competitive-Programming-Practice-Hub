// Which CSES tasks to do next. CSES has no ratings: many solvers means an easier task.
const MAX_ATTEMPTED = 3;
const MAX_PER_SECTION = 2;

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

/** Interactive tasks cannot be run on samples, so they come up only when their section is chosen. */
const isInteractive = (section) => /interactive/i.test(section);

/** Does not name the section: "Dynamic Programming" would give away how to solve the task. */
function reasonFor(task) {
  if (task.status === 'attempted') return 'You tried this one before and have not solved it yet.';
  if (task.solvedBy === 1) return 'Solved by 1 person so far.';
  return `Solved by ${task.solvedBy.toLocaleString('en-US')} people so far.`;
}

/** The same seed gives the same list. */
export function suggestTasks(list, { count = 10, section = '', seed = Math.random() } = {}) {
  const next = random(seed);
  // Up to about a third more or less popular counts as similar, and may change places.
  const pool = list.tasks
    .map((task) => ({ task, score: Math.log(task.solvedBy + 1) + next() * 0.3 }))
    .filter(({ task }) => task.status !== 'solved' && (section ? task.section === section : !isInteractive(task.section)))
    .sort((a, b) => b.score - a.score)
    .map(({ task }) => task);

  const picked = [];
  const perSection = new Map();
  const take = (tasks, limit) => {
    for (const task of tasks) {
      const used = perSection.get(task.section) ?? 0;
      if (picked.length >= limit) return;
      if (!section && used >= MAX_PER_SECTION) continue;
      perSection.set(task.section, used + 1);
      picked.push(task);
    }
  };
  take(pool.filter((t) => t.status === 'attempted'), Math.min(count, MAX_ATTEMPTED));
  take(pool.filter((t) => t.status === 'none'), count);

  return picked.map((task) => ({ ...task, reason: reasonFor(task) }));
}
