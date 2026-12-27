// Submits on oj.uz through its own submit page, in a tab the person can see. The page's own button is pressed at most once.
// Sign-in and "are you human" checks are left to the person: this only waits until the page itself says they are done.
import { SITE, parseSubmission } from './parse.js';
import { OjError } from './errors.js';

const NOTHING = 'Nothing was submitted.';
const MAYBE = 'The code may have been submitted. Look at your submissions on oj.uz before you submit again.';
const norm = (s) => String(s ?? '').replace(/\r\n?/g, '\n');

/**
 * Runs inside the oj.uz page (main world), so it must not use anything from this file. `op`: look, fill, press or result.
 * `run` names one submission. The page and its tab (sessionStorage) remember it, and who pressed the button: the app or the person.
 */
export function inPage(origin, op, { run, language, texts, path } = {}) {
  if (location.origin !== origin) return null;
  if ((op === 'fill' || op === 'press') && (!path || location.pathname.replace(/\/$/, '') !== path)) return null;
  const text = (el) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const challenge = Boolean(window._cf_chl_opt) || /^(just a moment|attention required)/i.test(document.title);
  const loaded = performance.timeOrigin; // another number after a reload

  if (op === 'result') {
    const row = document.querySelector('table.table-condensed > tbody > tr') ?? document.querySelector('.progressbar')?.closest('tr');
    const heads = [...(row?.closest('table').querySelectorAll('thead th') ?? [])].map((th) => text(th).toLowerCase());
    const cell = (pattern, fallback) => { const i = heads.findIndex((t) => pattern.test(t)); return row?.children[i >= 0 ? i : fallback]; };
    const bar = row?.querySelector('.progressbar .text') ?? row?.querySelector('.progressbar');
    return {
      path: location.pathname, challenge, loaded, found: Boolean(bar), score: text(bar),
      language: text(cell(/language/, 4)), time: text(cell(/execution|cpu|^time$/, 6)), memory: text(cell(/memory/, 7)),
      compile: (document.querySelector('#compilation_message')?.textContent ?? '').slice(0, 100000),
    };
  }

  let kept = null;
  try { kept = JSON.parse(sessionStorage.getItem('cfPractice')); } catch { /* the page's own copy is enough */ }
  const mark = [window.cfPractice, kept].find((m) => m?.run === run) ?? null;
  const remember = (by) => {
    window.cfPractice = { run, by };
    try { sessionStorage.setItem('cfPractice', JSON.stringify(window.cfPractice)); } catch { /* as above */ }
  };

  const select = document.querySelector('#programmingLanguageId, select[name="programmingLanguageId"]');
  const form = document.querySelector('#problemSubmissionForm') ?? select?.closest('form') ?? null;
  // What the server tells the site's script about this form: the number of files, its messages, and whether the script has taken over.
  const setup = [...document.querySelectorAll('script[data-client-init="problem-submit"]')].map((el) => {
    try { return { ...JSON.parse(el.textContent), done: el.dataset.clientInitProcessed === 'true' }; } catch { return null; }
  }).find((s) => s?.mode === 'text');
  const submits = [...(form?.elements ?? [])].filter((el) => el.type === 'submit');
  const button = document.querySelector('#submitProblemButton') ?? (submits.length === 1 ? submits[0] : null);

  // The site keeps its Ace editors in `aceEditors`. The rest is for the day it changes.
  // A page's `let` or `const` is not on window, but its name works.
  const own = window.aceEditors ?? (typeof aceEditors === 'undefined' ? null : aceEditors);
  const editors = (() => {
    const usual = (e) => typeof e?.getValue === 'function' && typeof e.setValue === 'function' && { get: () => e.getValue(), set: (s) => e.setValue(s, -1) };
    if (own?.length) return Array.from(own, usual);
    const kinds = [
      ['.ace_editor', (el) => usual(el.env?.editor ?? window.ace?.edit(el))],
      ['.CodeMirror', (el) => usual(el.CodeMirror)],
      ['.cm-content', (el) => {
        const view = (el.cmTile ?? el.cmView)?.view;
        return view && { get: () => view.state.doc.toString(), set: (s) => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: s } }) };
      }],
      ['.monaco-editor[data-uri]', (el) => usual(window.monaco?.editor?.getEditors?.().find((e) => e.getDomNode?.() === el || el.contains(e.getDomNode?.())))],
      ['textarea:not([name^="cf-"], [name*="captcha"])', (el) => !el.disabled && !el.readOnly && { get: () => el.value,
        set(s) { el.value = s; for (const type of ['input', 'change']) el.dispatchEvent(new Event(type, { bubbles: true })); } }],
    ];
    for (const from of [form, document]) for (const [selector, open] of kinds) {
      const found = [...(from?.querySelectorAll(selector) ?? [])];
      if (found.length) return found.map(open);
    }
    return [];
  })();
  const ready = editors.length > 0 && editors.every(Boolean) && editors.length >= (setup?.fileCount ?? 1);
  const token = form?.querySelector('[name="cf-turnstile-response"]');

  if (op === 'fill') {
    if (select.value !== language) { select.value = language; select.dispatchEvent(new Event('change', { bubbles: true })); }
    editors.forEach((e, i) => { if (e.get() !== texts[i]) e.set(texts[i]); });
    if (window.cfPractice?.run !== run) {
      remember(mark?.by ?? null);
      // After a human check the person may press the page's button before the app does.
      const person = () => { if (!window.cfPractice.by) remember('person'); };
      form.addEventListener('submit', person, true);
      if (button.type !== 'submit') button.addEventListener('click', person, true);
    }
    return { language: select.value, texts: editors.map((e) => e.get()) };
  }

  if (op === 'press') {
    const same = (a, b) => a.replace(/\r\n?/g, '\n') === b.replace(/\r\n?/g, '\n');
    if (mark?.by) return 'again';
    if (window.cfPractice?.run !== run || !ready || select?.value !== language || editors.length !== texts.length
      || !editors.every((e, i) => same(e.get(), texts[i]))) return 'changed';
    if (!button || button.disabled) return 'button';
    if (token && !token.value) return 'check';
    if (button.type === 'submit' && !form.noValidate && !form.checkValidity()) return 'incomplete';
    remember('app');
    button.click();
    return 'pressed';
  }

  const links = [...document.querySelectorAll('.login-bar a[href]')].map((a) => new URL(a.href).pathname);
  const flash = document.querySelector('#submissionResultFlash');
  const said = flash && getComputedStyle(flash).display !== 'none' ? text(flash) : '';
  const failed = (setup?.messages?.submitFailed ?? '').replace(/\s+/g, ' ').trim();
  const names = [...document.querySelectorAll('[id^="submissionCodeTab-"]')].map((el) => [Number(el.id.split('-')[1]), text(el)]).sort((a, b) => a[0] - b[0]);
  return {
    path: location.pathname, ready: document.readyState !== 'loading', challenge, loaded,
    from: document.referrer.startsWith(`${location.origin}/`) ? new URL(document.referrer).pathname : '',
    ours: Boolean(mark), sentBy: mark?.by ?? null, fresh: window.cfPractice?.run !== run,
    signedOut: links.includes('/login') || location.pathname === '/login', signedIn: links.some((p) => p.startsWith('/profile/')),
    page: Boolean(document.querySelector('.login-bar, .navbar')),
    form: Boolean(form), otherForm: Boolean(document.querySelector('#problemSubmissionFileForm, #problemSubmissionZipForm')),
    editors: ready && (!setup || setup.done) ? editors.length : 0, names: names.map(([, name]) => name),
    guessed: Boolean(setup) && !own?.length, // the site's script reads `aceEditors`, which can still come
    button: Boolean(button), busy: Boolean(button?.disabled),
    languages: select ? [...select.options].filter((o) => o.value && !o.disabled).map((o) => ({ value: o.value, text: text(o) })) : [],
    check: token?.value ? 'done' : token || form?.querySelector('.cf-turnstile') ? 'waiting' : document.querySelector('script[src*="/turnstile/"]') ? 'unknown' : 'none',
    flash: said, refused: Boolean(failed) && said !== failed, // the site shows one fixed text when it got no proper answer
    notice: [...document.querySelectorAll('.alert-danger')].filter((el) => el !== flash).map(text).find(Boolean) ?? '',
  };
}

// ---- on the app's side ----

/** The page's C++ option for the wanted standard, else the newest one below it. Never another language. */
export function chooseLanguage(options, wanted) {
  const want = Number(/(\d\d)\s*$/.exec(wanted)?.[1] ?? 20);
  const cpp = options.map((o) => ({ ...o, std: Number(/^(?:GNU )?(?:C|G)\+\+\s?(\d\d)\b/i.exec(o.text)?.[1] ?? /^cpp(\d\d)/i.exec(o.value)?.[1]) }))
    .filter((o) => o.std && !/clang|msvc|visual/i.test(`${o.text} ${o.value}`));
  const best = Math.max(...cpp.filter((o) => o.std <= want).map((o) => o.std), 0);
  return cpp.find((o) => o.std === best) ?? null;
}

/** The files in the order of the page's tabs, or null when those have other names. */
export function orderFiles(files, tabs) {
  if (files.length < 2 || !tabs.some(Boolean)) return files;
  const stem = (name) => name.trim().replace(/\.\w+$/, '').toLowerCase();
  const sorted = tabs.map((tab) => files.find((f) => stem(f.name) === stem(tab)));
  return tabs.length === files.length && sorted.every(Boolean) && new Set(sorted).size === files.length ? sorted : null;
}

const pathOf = (url) => { try { return new URL(url).pathname.replace(/(.)\/$/, '$1'); } catch { return ''; } };
const idIn = (url) => (String(url ?? '').startsWith(`${SITE}/`) ? Number(/^\/submission\/(\d{1,15})$/.exec(pathOf(url))?.[1] ?? 0) : 0);
const submitPath = (alias) => `/problem/submit/${alias}`;

export function createSubmitter({
  chrome = globalThis.chrome, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = () => Date.now(), locks = globalThis.navigator?.locks,
  stepMs = 700, pageMs = 90_000, personMs = 5 * 60_000, answerMs = 90_000, askAfterMs = 6000, settleMs = 10_000, callMs = 10_000, reloadMs = 15_000, quietMs = 60_000,
} = {}) {
  /** Resolves to null when the page cannot be asked now: still loading, an error page, or stopped by a dialog. */
  const ask = async (tab, op, args, documentId) => {
    if ((op === 'fill' || op === 'press') && !documentId) return null;
    const target = documentId ? { tabId: tab.id, documentIds: [documentId] } : { tabId: tab.id };
    const call = chrome.scripting.executeScript({ target, world: 'MAIN', func: inPage, args: [SITE, op, args ?? {}] });
    return Promise.race([call.then(([answer]) => {
      if (op === 'look' && answer?.result) return { ...answer.result, documentId: answer.documentId };
      return answer?.result ?? null;
    }, () => null), sleep(callMs).then(() => null)]);
  };
  const exists = (tabId) => chrome.tabs.get(tabId).then((t) => t ?? null, () => null);
  const urlOf = (t) => (t.url && t.url !== 'about:blank' ? t.url : t.pendingUrl) ?? '';
  const ours = (t) => urlOf(t).startsWith(`${SITE}/`);
  // The browser slows down the timers of an app page in the background, to one a minute in the end. News about the tab still arrives at once.
  const nap = (tab, ms) => {
    let wake;
    const news = new Promise((resolve) => { wake = (tabId) => { if (tabId === tab.id) resolve(); }; });
    const events = [chrome.tabs.onUpdated, chrome.tabs.onRemoved].filter(Boolean);
    for (const e of events) e.addListener(wake);
    return Promise.race([sleep(ms), news]).finally(() => { for (const e of events) e.removeListener(wake); });
  };

  const tabFor = async (t) => ({ id: t.id, app: (await chrome.tabs.getCurrent().catch(() => null))?.id ?? null, windowId: t.windowId, focused: false });
  async function openTab(path) {
    const app = await chrome.tabs.getCurrent().catch(() => null);
    const t = await chrome.tabs.create({ url: SITE + path, active: false, ...(app && { windowId: app.windowId, openerTabId: app.id }) });
    chrome.tabs.update(t.id, { autoDiscardable: false }).catch(() => {}); // unloading it to save memory would lose the answer
    return tabFor(t);
  }
  async function focus(tab) {
    if (tab.focused) return;
    tab.focused = true;
    await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
    await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
  }
  async function goBack(tab) { // only when the person is still on the tab we showed them
    if (!tab.focused) return;
    tab.focused = false;
    const t = await exists(tab.id);
    if (t?.active && tab.app != null) await chrome.tabs.update(tab.app, { active: true }).catch(() => {});
  }
  async function closeTab(tab) {
    const t = await exists(tab.id);
    if (!t || !ours(t) || t.active) return; // the person is looking at it, or uses it for something else
    await chrome.tabs.remove(tab.id).catch(() => {});
  }

  /** Fills in the page and presses its button. Returns when that has happened, or may have. */
  async function prepare(job, tab, onProgress, onPress) {
    const { path, files, wanted, run } = job;
    let deadline = now() + pageMs;
    let waiting = null; // what the person has to do: {key, code, late}
    let url = '';
    let since = {}; // when something was first seen on the page that is open now
    let reloads = 0;
    let moves = 0;
    let refusals = 0;
    let form = null;
    let formDocumentId;
    const after = (key, ms) => now() - (since[key] ??= now()) >= ms;
    const person = async (key, code, message, late) => {
      if (waiting?.key === key) return;
      waiting = { key, code, late };
      deadline = Math.max(deadline, now() + personMs);
      onProgress(message);
      await focus(tab);
    };
    const signIn = (message) => person('login', 'login_required', message, 'The sign-in on oj.uz was not finished.');

    for (;;) {
      await nap(tab, stepMs);
      const t = await exists(tab.id);
      if (!t) throw new OjError('rejected', 'The oj.uz tab was closed before the code was sent.');
      const p = ours(t) && !t.discarded ? await ask(tab, 'look', { run }) : null;
      if (p?.sentBy) return; // the person pressed the button
      if (form && !p && idIn(urlOf(t)) && after('unread', settleMs)) return; // the same, on a page that does not load
      if (now() > deadline) throw new OjError(waiting?.code ?? 'timeout', waiting?.late ?? 'The submit page of oj.uz did not load in time.');
      if (urlOf(t) !== url) {
        url = urlOf(t);
        since = {};
        if (waiting) deadline = Math.max(deadline, now() + personMs); // they are busy with it
      }
      if (!ours(t)) { if (url) await signIn('Sign in on the oj.uz tab. Your code is sent after that.'); continue; }
      if (t.discarded || !p?.ready || !(p.page || p.form || p.challenge)) {
        const dead = t.discarded || (t.status === 'complete' && after('dead', settleMs));
        if (dead && !form && reloads < 3) { reloads += 1; since = {}; await chrome.tabs.reload(tab.id).catch(() => {}); }
        continue;
      }
      if (p.challenge) { // most of these end by themselves, but some only run in a tab that is shown
        if (after('challenge', askAfterMs)) await person('guard', 'challenge', 'oj.uz is checking your browser. Finish the check on its tab. Your code is sent after that.', 'The check on oj.uz was not finished.');
        continue;
      }
      if (p.signedOut) { await signIn('You are not signed in to oj.uz. Sign in on its tab. Your code is sent after that.'); continue; }
      if (p.path.replace(/\/$/, '') !== path) { // signed in, but landed somewhere else
        if (t.status === 'loading' || !after('elsewhere', p.signedIn && !moves ? 0 : settleMs)) continue;
        if (++moves > 3) throw new OjError('form_changed', 'oj.uz led to another page than its submit page.');
        since = { elsewhere: now() };
        await chrome.tabs.update(tab.id, { url: SITE + path }).catch(() => {});
        deadline = Math.max(deadline, now() + pageMs);
        continue;
      }
      if (!p.form && p.otherForm) throw new OjError('form_changed', 'This problem takes files instead of code.');
      if (!p.form || !p.button || !p.languages.length || !p.editors) {
        if (t.status === 'loading') since.missing = now();
        if (after('missing', settleMs)) throw new OjError('form_changed', p.notice || 'The code box or the Submit button was not found.');
        continue;
      }
      if (p.guessed && !after('guessed', askAfterMs)) continue;
      if (waiting && waiting.key !== 'check') { waiting = null; deadline = Math.max(deadline, now() + pageMs); }

      if (!form) {
        if (!p.documentId) throw new OjError('form_changed', 'The browser could not identify the oj.uz submit page.');
        if (p.editors !== files.length) throw new OjError('form_changed', `The page asks for ${p.editors} ${p.editors === 1 ? 'file' : 'files'}, and the app has ${files.length}.`);
        const sorted = orderFiles(files, p.names);
        if (!sorted) throw new OjError('form_changed', `The page calls the files ${p.names.join(' and ')}, and the app has ${files.map((f) => f.name).join(' and ')}.`);
        const option = chooseLanguage(p.languages, wanted);
        if (!option) throw new OjError('form_changed', 'The page does not offer C++.');
        form = { run, language: option.value, texts: sorted.map((f) => f.text), path };
        formDocumentId = p.documentId;
        onProgress(`Filling in your code as ${option.text}.`);
      }
      if (p.documentId !== formDocumentId) throw new OjError('form_changed', 'The oj.uz submit page changed before the code was sent.');
      const got = await ask(tab, 'fill', form, formDocumentId);
      if (!got) throw new OjError('form_changed', 'The oj.uz submit page changed before the code could be filled in.');
      if (got.language !== form.language || !got.texts.every((s, i) => norm(s) === norm(form.texts[i]))) {
        throw new OjError('form_changed', 'The code did not fit into the oj.uz form unchanged.');
      }
      if (p.check === 'waiting') {
        if (after('check', askAfterMs)) await person('check', 'challenge', 'oj.uz wants to know that you are human. Finish the check on its tab. Your code is sent after that.', 'The check on oj.uz was not finished.');
        continue;
      }
      if (p.check === 'unknown' && !after('noCheck', askAfterMs)) continue; // the check may still be on its way
      if (p.busy) continue;

      onProgress('Sending your code to oj.uz.');
      onPress(true); // from here on every doubt counts as "may have been submitted"
      const answer = await ask(tab, 'press', form, formDocumentId);
      if (!['changed', 'button', 'check', 'incomplete'].includes(answer)) return; // pressed, now or by the person, or no answer
      onPress(false); // the page says that it was not pressed
      if (++refusals > 5) throw new OjError('form_changed', answer === 'incomplete' ? 'The form on oj.uz asks for something more.' : 'The form changed while it was being filled in.');
    }
  }

  /** After the press: waits for the page of the submission. */
  async function outcome({ path, run }, tab) {
    const until = now() + answerMs;
    let last = '';
    let away = 0;
    for (;;) {
      await nap(tab, stepMs);
      const t = await exists(tab.id);
      if (!t) throw new OjError('unknown', 'The oj.uz tab was closed while the code was being sent.');
      const id = idIn(t.pendingUrl) || idIn(t.url);
      if (id) return id;
      const p = ours(t) && !t.discarded ? await ask(tab, 'look', { run }) : null;
      if (p && idIn(SITE + p.path)) return idIn(SITE + p.path);
      if (!ours(t) || (p?.ready && p.path.replace(/\/$/, '') !== path)) {
        if (t.status !== 'loading' && ++away > 2) throw new OjError('unknown', 'The oj.uz tab went to another page while the code was being sent.');
      } else if (p?.ready && p.fresh && !p.challenge) {
        throw new OjError('unknown', p.notice ? `oj.uz says "${p.notice.slice(0, 300)}".` : 'The oj.uz page was loaded again while the code was being sent.');
      } else if (p?.flash && !p.busy) {
        if (p.flash === last) {
          if (p.refused) throw new OjError('rejected', p.flash.slice(0, 300).replace(/([^.!?])$/, '$1.')); // the page says why, and stays on the form
          throw new OjError('unknown', `oj.uz says "${p.flash.slice(0, 300)}".`); // its answer was lost, or it is not clear what this means
        }
        last = p.flash;
      }
      if (now() > until) throw new OjError('timeout', 'oj.uz did not show the submission in time.');
    }
  }

  /**
   * Resolves to {submissionId, tab}. `files` are {name, text}.
   * `onStep({run, tabId, windowId, pressed})` is called before each step that must not be forgotten when the app is closed.
   */
  async function send(alias, files, wanted, { onProgress = () => {}, onStep = () => {} } = {}) {
    const job = { path: submitPath(alias), files, wanted, run: crypto.randomUUID() };
    let pressed = false;
    let tab = null;
    try {
      const empty = files.find((f) => !f.text.trim());
      if (empty) throw new OjError('rejected', `${empty.name} is empty.`);
      if (await chrome.permissions?.contains({ origins: [`${SITE}/*`] }).catch(() => true) === false) {
        throw new OjError('offline', 'The browser does not let CF Practice open oj.uz. Click the reload arrow on CF Practice at chrome://extensions, and check there that its site access includes oj.uz.');
      }
      onProgress('Opening the submit page of oj.uz.');
      tab = await openTab(job.path);
      const step = (value) => { pressed = value; onStep({ run: job.run, tabId: tab.id, windowId: tab.windowId, pressed }); };
      step(false);
      await prepare(job, tab, onProgress, step);
      if (!pressed) step(true);
      const submissionId = await outcome(job, tab);
      await goBack(tab);
      return { submissionId, tab };
    } catch (err) {
      const known = err instanceof OjError ? err : new OjError('unknown', `Something went wrong (${err.message}).`);
      const sent = pressed && known.code !== 'rejected';
      if (sent) Object.assign(known, { maybeSubmitted: true, tab, run: job.run });
      known.message += ` ${sent ? MAYBE : NOTHING}`;
      if (tab && !sent && known.code !== 'login_required' && known.code !== 'challenge') { await goBack(tab); await closeTab(tab); }
      throw known;
    }
  }
  const LOCK = 'cfp-ojuz-submit';
  /** `send`, but only in one tab of the app at a time. */
  const submit = (...args) => (!locks ? send(...args) : locks.request(LOCK, { ifAvailable: true }, (lock) => {
    if (!lock) throw new OjError('rejected', `Another tab of this app is submitting to oj.uz right now. ${NOTHING}`);
    return send(...args);
  }));

  /** After the app was closed while sending: {sent, tab}, or null while another tab of the app is on it. `step` is what onStep told last. */
  async function recover({ run, tabId, pressed }) {
    if ((await locks?.query())?.held.some((l) => l.name === LOCK)) return null;
    const t = await exists(tabId);
    let p = null;
    for (let i = 0; i < 10 && !p && t && ours(t); i++) { // it may be loading the page of the submission right now
      if (i) await nap(t, stepMs);
      p = await ask(t, 'look', { run });
    }
    const tab = p?.ours ? await tabFor(t) : null; // numbers of tabs are used again after a restart of the browser
    const sent = p?.ours ? Boolean(p.sentBy) : pressed;
    if (tab && !sent) await closeTab(tab);
    return { sent, tab };
  }

  /** For a submission in doubt: {id} when its tab got there after all, {gone} when it never will. */
  async function landed({ tab, run }, alias) {
    const t = tab && await exists(tab.id);
    if (!t || !ours(t) || t.discarded) return { gone: true };
    const p = await ask(tab, 'look', { run });
    if (!p?.ready) return {};
    const id = idIn(SITE + p.path);
    // The person may use this tab to look at older submissions, so it has to come straight from the submit page.
    if (id) return p.sentBy && [submitPath(alias), p.path].includes(p.from) ? { id } : { gone: true };
    return { gone: !p.sentBy || p.fresh || p.path.replace(/\/$/, '') !== submitPath(alias) || Boolean(p.flash && !p.busy) };
  }

  /** One look at the submission page. `watch` keeps {tab, last, ...} between looks. Returns {submission, stop, note}. */
  async function look(watch, submissionId) {
    const path = `/submission/${submissionId}`;
    const t = watch.tab && await exists(watch.tab.id);
    if (watch.over) return {};
    const forget = async () => { // closed, or the person went somewhere else with it
      if (watch.reopened) return { stop: 'The oj.uz tab was closed, so the score cannot be read. Open the submission on oj.uz.' };
      watch.reopened = true;
      watch.tab = await openTab(path);
      watch.since = now();
      return {};
    };
    const reload = async () => { watch.since = now(); await chrome.tabs.reload(watch.tab.id).catch(() => {}); };
    if (!t) return forget();
    if (t.discarded) { await reload(); return {}; }
    if (!ours(t)) return t.status === 'loading' ? {} : forget();
    // The page updates itself, but its connection for that may be missing, and an error page never does. So it is loaded again now and then.
    const wait = async () => {
      if (now() - (watch.since ??= now()) < (t.active ? 60_000 : Math.min(60_000, reloadMs * 2 ** (watch.reloads ?? 0)))) return;
      watch.reloads = (watch.reloads ?? 0) + 1;
      await reload();
    };
    const r = await ask(watch.tab, 'result');
    if (!r) { await wait(); return {}; }
    if (r.challenge) {
      if (now() - (watch.challenge ??= now()) < askAfterMs) return {};
      await focus(watch.tab);
      return { note: 'oj.uz is checking your browser. Finish the check on its tab.' };
    }
    watch.challenge = null;
    if (r.path.replace(/\/$/, '') !== path) {
      if (t.status === 'loading' || idIn(t.pendingUrl) === submissionId) return {};
      if (r.path !== '/login') return forget();
      await focus(watch.tab);
      return { note: 'oj.uz asks you to sign in. Do that on its tab to see the score here.' };
    }
    await goBack(watch.tab);
    if (!r.found) { await wait(); return {}; }

    const failed = /compil\w* error|컴파일\s*(에러|오류|실패)/i.test(r.score);
    const submission = parseSubmission(submissionId, failed ? { ...r, score: 'Compilation error' } : r, watch.at ??= now());
    const key = `${r.score}|${r.time}|${r.memory}`;
    watch.same = watch.last === key ? watch.same + 1 : 0;
    if (watch.last !== key) watch.since = watch.changed = now();
    watch.last = key;
    const open = { submission: { ...submission, verdict: null } };
    if (submission.verdict === null) { await wait(); return open; }
    if (!watch.same) return open; // two looks have to agree
    // The points may pass through several values while the tests run ("0 / 100" first), so anything but a full score has to be there
    // after a reload too. That also brings the compiler's message, which a live update may leave out.
    const sure = failed ? submission.compileOutput.trim() : submission.verdict === 'OK' && submission.timeMs !== null;
    if (!sure) {
      if (watch.confirm?.key !== key) { watch.confirm = { key, loaded: r.loaded }; await reload(); return open; }
      if (watch.confirm.loaded === r.loaded) { await wait(); return open; } // still the old page
      if (!failed && submission.timeMs === null && now() - watch.changed < quietMs) { await wait(); return open; } // no running time: probably not done
    }
    await closeTab(watch.tab);
    return { submission };
  }

  /** The person has submitted again, so nobody waits for this one any more. */
  async function drop(watch) { watch.over = true; if (watch.tab) await closeTab(watch.tab); }

  return { submit, look, landed, recover, drop };
}

let shared = null;
const main = () => (shared ??= createSubmitter());
export const submitCode = (...args) => main().submit(...args);
export const lookAtSubmission = (...args) => main().look(...args);
export const lookForSubmission = (...args) => main().landed(...args);
export const recoverSubmission = (...args) => main().recover(...args);
export const dropSubmission = (...args) => main().drop(...args);
