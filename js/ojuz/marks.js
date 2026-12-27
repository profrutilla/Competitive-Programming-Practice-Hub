// Turns what oj.uz shows into the state of each problem: solved, partial, tried (0 points) or none.
export const STATUSES = ['solved', 'partial', 'tried', 'none'];

const further = (a, b) => STATUSES.indexOf(a.status) - STATUSES.indexOf(b.status) || (b.score ?? 0) / b.max - (a.score ?? 0) / a.max;

/**
 * `profile` = {solved, tried} of the signed-in person, or null when it could not be read. `old` = marks of the same person from before.
 * Round pages show "0 / 100" both for a problem that got no points and for one that was never tried, so the profile decides that.
 * A mark never gets worse: the best score counts on oj.uz, and a page may have been read just before a better verdict came.
 */
export function withMarks(tasks, { account, profile = null, old = [] }) {
  const before = new Map();
  for (const t of old) if (!before.has(t.id) || further(t, before.get(t.id)) < 0) before.set(t.id, t);
  return tasks.map((t) => {
    if (account === null) return { ...t, status: 'none', score: null };
    const kept = before.get(t.id);
    const max = t.score === null && kept ? kept.max : t.max; // without a score, the page did not say the maximum either
    const score = Math.max(t.score ?? 0, kept?.max === max ? kept.score ?? 0 : 0);
    if (kept?.status === 'solved' || profile?.solved.has(t.alias) || score >= max) return { ...t, max, status: 'solved', score: max };
    if (score > 0) return { ...t, max, status: 'partial', score };
    const tried = Boolean(profile?.tried.has(t.alias) || (kept && kept.status !== 'none'));
    return { ...t, max, status: tried ? 'tried' : 'none', score: tried ? 0 : null };
  });
}

/** After a submission: the best score counts, as on oj.uz. */
export function improve(task, { score, max }) {
  if (score == null || task.status === 'solved' || (task.score ?? -1) >= score) return false;
  task.max = max;
  task.score = score;
  task.status = score >= max ? 'solved' : score > 0 ? 'partial' : 'tried';
  return true;
}
