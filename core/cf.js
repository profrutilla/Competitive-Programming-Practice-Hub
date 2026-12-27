// Codeforces API client. Every call goes through one queue, so calls never overlap
// and their starts are at least `minGapMs` apart (the API allows one call per 2 seconds).

export const DEFAULT_GAP_MS = 2100;
const API = 'https://codeforces.com/api/';
export const contestArea = (contestId) => (contestId >= 100_000 ? 'gym' : 'contest');
const NUMERIC_INDEX = /^\d{1,4}$/;
export const isProblemIndex = (index) => NUMERIC_INDEX.test(index) || /^[A-Z][A-Z0-9]{0,3}$/i.test(index);
export const problemKey = ({ contestId, index }) => `${contestId}${NUMERIC_INDEX.test(index) ? '-' : ''}${index.toUpperCase()}`;
export const parseProblemKey = (key) => /^\d{1,8}(?:-\d{1,4}|[A-Z][A-Z0-9]{0,3})$/i.test(key) ? key.toUpperCase() : null;

/** kind: 'network' | 'bad_response' | 'api' | 'not_found' | 'limit' | 'aborted' */
export class CfError extends Error {
  constructor(kind, message) {
    super(message);
    this.name = 'CfError';
    this.kind = kind;
  }
}

const delay = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) return reject(aborted());
  const onAbort = () => { clearTimeout(timer); reject(aborted()); };
  const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
  signal?.addEventListener('abort', onAbort, { once: true });
});

const aborted = () => new CfError('aborted', 'Cancelled.');

export function createCfClient({ fetch = globalThis.fetch, minGapMs = DEFAULT_GAP_MS, timeoutMs = 30_000 } = {}) {
  let tail = Promise.resolve();
  let lastStart = -Infinity;

  async function request(method, params, signal) {
    const wait = lastStart + minGapMs - performance.now();
    if (wait > 0) await delay(wait, signal);
    if (signal?.aborted) throw aborted();
    lastStart = performance.now();

    const url = `${API}${method}${Object.keys(params).length ? `?${new URLSearchParams(params)}` : ''}`;
    const ctrl = new AbortController();
    // Raced as well as aborted, so a fetch that ignores its signal cannot block the queue.
    let stop;
    const stopped = new Promise((_, reject) => {
      stop = (err) => { reject(err); ctrl.abort(); };
    });
    const timer = setTimeout(() => stop(new CfError('network', 'Codeforces took too long to answer.')), timeoutMs);
    const onAbort = () => stop(aborted());
    signal?.addEventListener('abort', onAbort, { once: true });

    let text;
    try {
      text = await Promise.race([
        stopped,
        (async () => {
          const res = await fetch(url, { signal: ctrl.signal, headers: { accept: 'application/json' } });
          return res.text();
        })(),
      ]);
    } catch (err) {
      if (err instanceof CfError) throw err;
      throw new CfError('network', 'Could not reach Codeforces.');
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }

    let body;
    try { body = JSON.parse(text); } catch { /* an HTML error page */ }
    if (body?.status === 'OK' && body.result !== undefined) return body.result;
    if (body?.status === 'FAILED') {
      const comment = String(body.comment ?? 'unknown error');
      if (/limit exceeded/i.test(comment)) throw new CfError('limit', 'Codeforces asked us to slow down.');
      if (/not found/i.test(comment)) throw new CfError('not_found', comment.replace(/^handles?:\s*/i, ''));
      throw new CfError('api', `Codeforces said: ${comment.slice(0, 200)}`);
    }
    throw new CfError('bad_response', 'Codeforces is not answering properly right now.');
  }

  function call(method, params = {}, { signal } = {}) {
    const run = async () => {
      try {
        return await request(method, params, signal);
      } catch (err) {
        if (err.kind !== 'limit') throw err;
        return request(method, params, signal);
      }
    };
    const result = tail.then(run);
    tail = result.catch(() => {});
    return result;
  }

  const list = (value) => {
    if (!Array.isArray(value)) throw new CfError('bad_response', 'Codeforces sent data in an unexpected form.');
    return value;
  };

  return {
    call,
    async submissions(handle, { count, signal } = {}) {
      const params = count ? { handle, from: 1, count } : { handle };
      return list(await call('user.status', params, { signal })).flatMap(toSubmission);
    },
    async ratedContests(handle, { signal } = {}) {
      return list(await call('user.rating', { handle }, { signal })).map((c) => c.contestId);
    },
    async userInfo(handle, { signal } = {}) {
      const [u] = list(await call('user.info', { handles: handle }, { signal }));
      if (!u) throw new CfError('not_found', `User with handle ${handle} not found`);
      return { rating: u.rating ?? null, maxRating: u.maxRating ?? null, rank: u.rank ?? null };
    },
    async problems({ signal } = {}) {
      const result = await call('problemset.problems', {}, { signal });
      const problems = list(result?.problems);
      if (!problems.length) throw new CfError('bad_response', 'Codeforces sent an empty problem list.');
      const counts = new Map(list(result.problemStatistics ?? []).map((s) => [problemKey(s), s.solvedCount]));
      return problems.filter((p) => p.contestId && p.index).map((p) => ({
        contestId: p.contestId,
        index: p.index,
        name: p.name,
        rating: p.rating ?? null,
        tags: p.tags ?? [],
        solvedCount: counts.get(problemKey(p)) ?? null,
      }));
    },
  };
}

const RUNNING = new Set(['TESTING', 'SUBMITTED']);
/** null while the submission is still queued or being judged. */
export const isFinal = (sub) => sub?.verdict != null && !RUNNING.has(sub.verdict);

function toSubmission(s) {
  const p = s.problem ?? {};
  const contestId = p.contestId ?? s.contestId;
  if (!contestId || !p.index) return []; // e.g. acm.sgu.ru problems, which have no contest
  return [{
    id: s.id,
    contestId,
    index: p.index,
    name: p.name,
    rating: p.rating ?? null,
    tags: p.tags ?? [],
    verdict: s.verdict ?? null,
    passedTestCount: s.passedTestCount ?? 0,
    timeMs: s.timeConsumedMillis ?? 0,
    memoryBytes: s.memoryConsumedBytes ?? 0,
    language: s.programmingLanguage ?? '',
    createdAt: s.creationTimeSeconds * 1000,
  }];
}
