// One update of an olympiad's problem list: which pages to read, and what happens when some of them cannot be read.
import { OjError } from './errors.js';
import { withMarks } from './marks.js';
import { roundOf } from './olympiads.js';

const CATALOGUE_AGE = 7 * 86_400_000; // new problems come once or twice a year
const RETRY_AGE = CATALOGUE_AGE - 3_600_000; // for a round that is missing: try again in an hour, or when the person asks
const RESUME_AGE = 5 * 60_000;
const HOPELESS = new Set(['offline', 'timeout', 'challenge', 'login_required']); // the next page would fail in the same way

/**
 * `client` = {loadRounds, loadRound, loadProfile}, `olympiad` is one of olympiads.js. Reads the newest round, the profile, and the rounds where
 * the points can have changed. The whole list is read when there is none yet, or it is old. Without the profile nobody knows where points came in
 * on the site itself. `everything`: the person asked for this update. `latest` gives the list as it is stored when the pages have been read: a verdict
 * or another tab may have changed it meanwhile. `resume` keeps the pages of a first load that broke off, for the next try.
 * `onAccount` hears who is signed in (null: nobody) with every page, long before the list is ready.
 * Returns {list, warning}. The warning says what could not be read; the marks from before are kept there.
 */
export async function updateList(client, olympiad, { old = null, everything = false, latest = async () => null, resume = new Map(), say = () => {}, onAccount = () => {}, now = () => Date.now() } = {}) {
  const has = (round) => Boolean(old?.tasks.some((t) => t.round === round.id));
  const age = old && Math.abs(now() - old.catalogueAt);
  const whole = !old || age > CATALOGUE_AGE || (everything && age >= RETRY_AGE);
  const pages = new Map(); // round id -> tasks read now
  const failed = new Map(); // round -> error
  let { rounds, catalogueAt } = old ?? {};
  let account;

  // Pages of two people, or of nobody and somebody, make no list.
  const seen = (got) => {
    onAccount(got.account);
    if (account !== undefined && got.account !== account) throw new OjError('unknown', 'You signed in or out of oj.uz during the update. Please update once more.');
    account = got.account;
  };
  const read = async (round) => {
    const kept = resume.get(round.id);
    if (whole && kept?.account === account && now() - kept.at < RESUME_AGE) { pages.set(round.id, kept.tasks); return; }
    let got;
    try { got = await client.loadRound(round); } catch (e) {
      if (HOPELESS.has(e.code)) throw e;
      failed.set(round, e);
      return;
    }
    seen(got);
    pages.set(round.id, got.tasks);
    if (!old) resume.set(round.id, { ...got, at: now() });
  };

  if (whole) {
    rounds = [];
    for (const series of olympiad.series) {
      let got;
      try { got = await client.loadRounds(series); } catch (e) {
        if (HOPELESS.has(e.code)) throw e;
        failed.set({ name: `the list of ${series.title}` }, e);
        rounds.push(...(old?.rounds ?? []).filter((r) => roundOf(r.id, series)));
        continue;
      }
      seen(got);
      rounds.push(...got.rounds);
      for (const [id, tasks] of Object.entries(got.shown ?? {})) pages.set(id, tasks);
    }
    rounds.sort((a, b) => b.year - a.year); // the series of one year stay in the order of olympiads.js
    const left = rounds.filter((r) => !pages.has(r.id));
    for (const [i, round] of left.entries()) {
      say(`Reading ${round.name} (${i + 1} of ${left.length})`);
      await read(round);
    }
    if (!pages.size) throw [...failed.values()][0];
    catalogueAt = now() - ([...failed.keys()].every(has) ? 0 : RETRY_AGE);
    rounds = rounds.filter((r) => pages.get(r.id)?.length !== 0); // nothing on the site yet, or only a practice day
  } else {
    // This page also says who is signed in. Any other round does too, when the newest one is broken.
    for (const round of rounds) { await read(round); if (account !== undefined) break; }
    if (account === undefined) throw failed.get(rounds[0]);
  }

  const same = old !== null && old.account === account;
  let profile = null;
  let profileError = null;
  if (account !== null) {
    if (account === '') profileError = new Error('The page does not say who is signed in.');
    else try { profile = await client.loadProfile(account); } catch (e) { profileError = e; }
    const wanted = profile ? (t) => profile.tried.has(t.alias)
      : everything || !same ? () => true : (t) => ['partial', 'tried'].includes(t.status);
    for (const round of rounds) {
      if (whole || pages.has(round.id) || failed.has(round) || !old.tasks.some((t) => t.round === round.id && wanted(t))) continue;
      say(`Reading your points for ${round.name}`);
      await read(round);
    }
  }

  const kept = await latest();
  const marks = [...(same ? old.tasks : []), ...(kept?.account === account ? kept.tasks : [])];
  // A score from before belongs to who was signed in then.
  const tasks = rounds.flatMap((round) => pages.get(round.id) ?? old?.tasks.filter((t) => t.round === round.id).map((t) => ({ ...t, score: null })) ?? []);
  resume.clear();
  const missing = [...failed.keys()];
  const warning = [
    profileError && `your oj.uz profile could not be read, so problems you tried may be missing. ${profileError.message}`,
    missing.length > 0 && `${missing.map((r) => r.name).join(', ')} could not be read. ${failed.get(missing[0]).message}`,
  ].filter(Boolean).join(' Also, ');
  // A problem that two rounds share stays in the newer one, with the points of the page that shows more.
  const once = new Map();
  for (const t of tasks) {
    const first = once.get(t.id);
    if (!first) once.set(t.id, t); else if ((t.score ?? -1) > (first.score ?? -1)) once.set(t.id, { ...first, score: t.score, max: t.max });
  }
  return { list: { account, rounds, catalogueAt, fetchedAt: now(), tasks: withMarks([...once.values()], { account, profile, old: marks }) }, warning };
}
