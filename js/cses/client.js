// All traffic with cses.fi. The person's own sign-in applies because the browser adds it; cookies are never read here.
import * as parse from './parse.js';
import { CsesError, ORIGIN, buildSubmission, prepareSource, wantedStandard } from './form.js';

export { CsesError };

const NOTHING = 'Nothing was submitted.';
const MAYBE = 'The code may have been submitted. Look at your submissions on CSES before you submit again.';
const tidy = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
const samePath = (a, b) => a.replace(/\/$/, '') === b.replace(/\/$/, '');

function address(url) {
  try { const u = new URL(url); return u.origin === ORIGIN ? u : null; } catch { return null; }
}
const isLogin = (url) => /^\/login\/?$/.test(address(url)?.pathname ?? '');

/** The submission id, only from an address of the form https://cses.fi/problemset/result/<digits>/ */
function resultId(url) {
  const id = Number(/^\/problemset\/result\/(\d+)\/?$/.exec(address(url)?.pathname ?? '')?.[1]);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function errorTexts(doc) {
  const shown = (el) => !el.closest('[hidden], [style*="display:none"], [style*="display: none"], pre, script, template');
  return Array.from(doc.querySelectorAll('.error, .error-message, .alert-error, .alert-danger'))
    .filter(shown).map((el) => tidy(el.textContent)).filter(Boolean);
}

function positiveId(id) {
  if (!/^[1-9]\d{0,14}$/.test(String(id))) throw new CsesError('not_found', 'That is not a CSES number.');
  return Number(id);
}

/** Everything can be replaced for tests. */
export function createClient({
  fetch = (...args) => globalThis.fetch(...args),
  parseDocument = (html) => new DOMParser().parseFromString(html, 'text/html'),
  parser = parse,
  now = () => Date.now(),
  online = () => globalThis.navigator?.onLine !== false,
  // False right after an update until the extension is reloaded, or when the person limited its site access.
  allowed = async () => (await globalThis.chrome?.permissions?.contains({ origins: [`${ORIGIN}/*`] }).catch(() => true)) ?? true,
  gapMs = 500,
  timeoutMs = 20_000,
} = {}) {
  let tail = Promise.resolve();
  let lastStart = -Infinity;
  let submitting = false;

  /** One job at a time. A submit is one job, so no other request gets between reading the form and sending it. */
  function enqueue(job) {
    const run = tail.then(job);
    tail = run.catch(() => {});
    return run;
  }

  async function gap() {
    for (let left; (left = lastStart + gapMs - performance.now()) > 0;) await new Promise((r) => setTimeout(r, left));
    lastStart = performance.now();
  }

  /** Runs `use(signal)` with the time limit, also when what it waits for ignores the signal. */
  async function limited(use) {
    const abort = new AbortController();
    let timer;
    const late = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new CsesError('timeout', 'CSES did not answer in time.')), timeoutMs);
    });
    try { return await Promise.race([use(abort.signal), late]); } finally { clearTimeout(timer); abort.abort(); }
  }

  async function getPage(path) {
    await gap();
    if (!online()) throw new CsesError('offline', 'You are offline.');
    return limited(async (signal) => {
      let res, html;
      try {
        res = await fetch(ORIGIN + path, { credentials: 'include', cache: 'no-store', signal });
        html = await res.text();
      } catch {
        if (!await allowed()) throw new CsesError('offline', 'The browser does not let CF Practice open cses.fi. Click the reload arrow on CF Practice at chrome://extensions, and check there that its site access includes cses.fi.');
        throw new CsesError('offline', 'Could not reach CSES. Check your internet connection.');
      }
      return { status: res.status, url: res.url, doc: parseDocument(html) };
    });
  }

  /** personal: a page that CSES hides behind 404 while signed out. */
  function checkPage({ status, url, doc }, path, personal) {
    const signIn = () => new CsesError('login_required', 'Sign in to CSES first, at https://cses.fi/login.');
    if (isLogin(url) || status === 401) throw signIn();
    if (status === 404) {
      if (personal && !parser.accountOf(doc)) throw signIn();
      throw new CsesError('not_found', 'CSES has no such page.');
    }
    if (status !== 200) throw new CsesError('unknown', `CSES answered with error ${status}. Try again later.`);
    if (!address(url) || !samePath(address(url).pathname, path)) throw new CsesError('form_changed', 'CSES led to another page than the one asked for.');
    if (personal && doc.querySelector('a.account[href^="/login"]')) throw signIn();
    return doc;
  }

  function read(path, personal, use) {
    return enqueue(async () => {
      const doc = checkPage(await getPage(path), path, personal);
      try { return use(doc); } catch (err) {
        if (err instanceof CsesError) throw err;
        throw new CsesError('form_changed', `The CSES page is not as expected (${err.message}).`);
      }
    });
  }

  /** Sends the form, once. From here on every doubt counts as "may have been submitted". */
  function post({ action, body }, submitPath, oldErrors) {
    const doubt = (code, text) => new CsesError(code, `${text} ${MAYBE}`, { maybeSubmitted: true });
    return limited(async (signal) => {
      const res = await fetch(action, { method: 'POST', body, credentials: 'include', cache: 'no-store', redirect: 'follow', signal });
      const submissionId = resultId(res.url);
      // The address alone proves it, whatever the result page itself says.
      if (submissionId && res.redirected) return { submissionId };

      if (!res.redirected && [400, 401, 403, 404, 405, 411, 413, 415, 422, 429].includes(res.status)) {
        throw new CsesError('rejected', `CSES refused the code (error ${res.status}). Reload the page, check that you are signed in, and try again.`);
      }
      if (isLogin(res.url)) throw doubt('unknown', 'CSES asked for a sign-in after the code was sent.');
      if (res.status !== 200) throw doubt('unknown', `CSES answered with error ${res.status} after the code was sent.`);
      const doc = parseDocument(await res.text());
      if (res.redirected && samePath(address(res.url)?.pathname ?? '', submitPath)) {
        // Only a message that was not on the page before is an answer to this submit.
        const fresh = errorTexts(doc).filter((t) => !oldErrors.includes(t));
        if (fresh.length) throw new CsesError('rejected', `CSES did not accept the code: ${[...new Set(fresh)].join(' ').slice(0, 300)}`);
      }
      throw doubt('unknown', 'CSES did not show a result page after the code was sent.');
    }).catch((err) => {
      if (err instanceof CsesError && err.code !== 'timeout') throw err;
      if (err instanceof CsesError) throw doubt('timeout', 'CSES did not answer in time after the code was sent.');
      throw doubt('unknown', 'The connection to CSES broke while the code was being sent.');
    });
  }

  return {
    loadList: () => read('/problemset/list/', false, (doc) => parser.parseList(doc, now())),

    async loadTask(taskId) {
      return read(`/problemset/task/${positiveId(taskId)}`, false, (doc) => parser.parseTask(doc, now()));
    },

    async loadResult(subId) {
      const id = positiveId(subId);
      return read(`/problemset/result/${id}/`, true, (doc) => parser.parseResult(doc, id));
    },

    /** Call only from a trusted click or key press. Never sends twice, and never tries again by itself. */
    async submitTask(taskId, source, language) {
      if (submitting) throw new CsesError('rejected', 'Another submit to CSES is still in progress. This one was not sent.');
      submitting = true;
      let started = false;
      try {
        const id = positiveId(taskId);
        const text = prepareSource(source);
        wantedStandard(language);
        return await enqueue(async () => {
          const path = `/problemset/submit/${id}/`;
          const doc = checkPage(await getPage(path), path, true);
          const submission = buildSubmission(doc, id, text, language);
          await gap();
          if (!online()) throw new CsesError('offline', 'You are offline.');
          started = true;
          return post(submission, path, errorTexts(doc));
        });
      } catch (err) {
        if (started) throw err;
        const known = err instanceof CsesError ? err : new CsesError('unknown', `Something went wrong (${err.message}).`);
        if (!known.message.includes(NOTHING)) known.message += ` ${NOTHING}`;
        throw known;
      } finally {
        submitting = false;
      }
    },
  };
}

export const { loadList, loadTask, loadResult, submitTask } = createClient();
