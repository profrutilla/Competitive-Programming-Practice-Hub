// Holds the person's settings and Codeforces data in memory, keeps them on disk, and syncs them.
import { createCfClient, isFinal } from './cf.js';
import { buildView } from './recommend.js';

const HOUR = 3_600_000;
const NEWEST = 50;
const CLOCK_SKEW = 10 * 60_000;

export const DEFAULT_SETTINGS = {
  handle: '', std: 'c++23', minRating: null, maxRating: null, submitLanguage: 'C++23',
};

const EMPTY = { user: null, ratedContests: [], submissions: [] };

export async function createTracker({
  store, fetch, minGapMs, timeoutMs, log = () => {},
  syncIntervalMs = 60_000, watchIntervalMs = 4000, watchLimitMs = 180_000,
}) {
  const cf = createCfClient({ fetch, minGapMs, timeoutMs });

  const savedSettings = await store.read('settings');
  let settings = { ...DEFAULT_SETTINGS, ...savedSettings };
  let catalogue = (await store.read('problems')) ?? [];
  let account = EMPTY;
  let lastSuccess = null;
  const saved = await store.read('account');
  // Earlier versions had a built-in handle and did not save it until Settings was used.
  if (!settings.handle && saved?.handle) {
    settings.handle = saved.handle;
    await store.write('settings', settings);
  }
  if (settings.handle && saved?.handle === settings.handle) {
    account = { user: saved.user, ratedContests: saved.ratedContests, submissions: saved.submissions };
    lastSuccess = (await store.read('sync'))?.lastSuccess ?? null;
  }

  let error = null;
  let version = Date.now(); // stays increasing across restarts
  let view = null;
  let running = null;       // the current sync, if any
  let timer = null;
  let polling = false;
  let closed = false;
  let abort = new AbortController(); // replaced when the handle changes
  let fetchedAt = { submissions: 0, problems: 0, ratedContests: 0, user: 0 };
  const watches = new Map();

  const getView = () => (view ??= buildView({ catalogue, ...account }));
  const changed = () => { version = Math.max(version + 1, Date.now()); view = null; };
  const save = (name, value) => store.write(name, value).catch((err) => log(`Could not save ${name}: ${err.message}`));
  const saveAccount = () => save('account', { handle: settings.handle, ...account });

  function setAccount(part) {
    const [key] = Object.keys(part);
    if (JSON.stringify(account[key]) === JSON.stringify(part[key])) return;
    account = { ...account, ...part };
    if (key !== 'user') changed();
    saveAccount();
  }

  async function fetchSubmissions(count) {
    const { signal } = abort;
    let subs = await cf.submissions(settings.handle, { count, signal });
    if (count) {
      const merged = new Map(account.submissions.map((s) => [s.id, s]));
      // With no overlap, some submissions in between may be missing, so the next sync reads them all.
      if (subs.length >= count && !subs.some((s) => merged.has(s.id))) fetchedAt.submissions = 0;
      for (const s of subs) merged.set(s.id, s);
      subs = [...merged.values()];
    }
    signal.throwIfAborted();
    setAccount({ submissions: subs.sort((a, b) => b.id - a.id) });
  }

  const steps = {
    submissions: (full) => fetchSubmissions(full ? undefined : NEWEST),
    async problems() {
      const { signal } = abort;
      const list = await cf.problems({ signal });
      const key = (ps) => JSON.stringify(ps.map(({ solvedCount, ...p }) => p));
      const differs = key(list) !== key(catalogue);
      catalogue = list;
      view = null;
      if (differs) changed();
      save('problems', list);
    },
    async ratedContests() {
      setAccount({ ratedContests: await cf.ratedContests(settings.handle, { signal: abort.signal }) });
    },
    async user() {
      setAccount({ user: await cf.userInfo(settings.handle, { signal: abort.signal }) });
    },
  };

  async function runSync(manual) {
    const { signal } = abort;
    let failure = null;
    for (const name of settings.handle ? Object.keys(steps) : ['problems']) {
      const stale = Date.now() - fetchedAt[name] >= HOUR;
      const full = name === 'submissions' ? manual || !fetchedAt[name] : stale || (manual && name !== 'problems');
      if (!full && name !== 'submissions') continue;
      try {
        await steps[name](full);
        if (signal.aborted) return;
        if (full) fetchedAt[name] = Date.now();
      } catch (err) {
        if (signal.aborted) return;
        failure ??= err;
        // When Codeforces is down, the other calls would only wait for the same timeout.
        if (err.kind === 'network' || err.kind === 'bad_response') break;
      }
    }
    if (failure) {
      error = failure.message;
    } else if (!settings.handle) {
      error = null;
    } else {
      error = null;
      lastSuccess = Date.now();
      save('sync', { lastSuccess });
    }
  }

  function sync(manual = false) {
    if (closed || running) return running;
    clearTimeout(timer);
    const job = runSync(manual)
      .catch((err) => { error = 'The sync failed unexpectedly.'; log(err); })
      .finally(() => {
        if (running !== job) return; // the handle changed and a new sync took over
        running = null;
        if (!closed) timer = setTimeout(sync, syncIntervalMs);
      });
    running = job;
    return job;
  }

  function restart() {
    abort.abort();
    abort = new AbortController();
    running = null;
    clearTimeout(timer);
    watches.clear();
  }

  async function pollWatches() {
    if (polling) return;
    polling = true;
    while (watches.size && !closed) {
      const started = Date.now();
      try {
        await fetchSubmissions(NEWEST);
      } catch { /* try again at the next poll */ }
      for (const [id, w] of watches) {
        const done = account.submissions.some((s) => `${s.contestId}${s.index}` === id && isFinal(s)
          && !w.finalBefore.has(s.id) && s.createdAt >= w.startedAt - CLOCK_SKEW);
        if (done || Date.now() - w.startedAt >= watchLimitMs) watches.delete(id);
      }
      if (watches.size) await new Promise((r) => setTimeout(r, Math.max(0, started + watchIntervalMs - Date.now())));
    }
    polling = false;
  }

  return {
    getView,
    sync,
    get settings() { return settings; },
    get rating() { return account.user?.rating ?? null; },
    get watching() { return watches.size; },

    submissionsOf: (id) => account.submissions.filter((s) => `${s.contestId}${s.index}` === id),

    state: () => ({
      handle: settings.handle,
      user: account.user,
      stats: getView().stats,
      sync: { status: running ? 'syncing' : error ? 'error' : 'idle', lastSuccess, error: running ? null : error },
      version,
      settings,
    }),

    async updateSettings(patch) {
      const newHandle = patch.handle !== undefined && patch.handle !== settings.handle;
      const next = { ...settings, ...patch };
      if (newHandle) {
        restart();
        settings = next;
        account = EMPTY;
        lastSuccess = null;
        error = null;
        fetchedAt = { ...fetchedAt, submissions: 0, ratedContests: 0, user: 0 };
        changed();
        saveAccount();
        save('sync', { lastSuccess });
        sync();
      }
      settings = next;
      await store.write('settings', settings);
    },

    /** Polls quickly until a submission to this problem, made after this call, has its verdict. */
    watch(id) {
      if (!settings.handle) return;
      // Compared by submission id rather than time, because the PC clock can be wrong.
      const finalBefore = new Set(account.submissions.filter(isFinal).map((s) => s.id));
      watches.set(id, { startedAt: Date.now(), finalBefore });
      pollWatches();
    },

    async close() {
      closed = true;
      restart();
      await store.flush();
    },
  };
}
