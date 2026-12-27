// Service worker. Chrome may stop it at any moment, so every job lives in chrome.storage.session and
// each event handler starts from what is stored there.
import {
  isAppSender, isCodeforcesSender, isSubmissionsPage, loginUrl, targetsFor, validateRequest, CF_ORIGIN,
} from './protocol.js';

const AUTO_MS = 60_000;          // limit for a page that needs nothing from the person
const PERSON_MS = 5 * 60_000;    // limit for sign-in, captcha or Cloudflare check
const KEEP_MS = 10 * 60_000;     // how long a finished job is remembered
const ALARM = 'cfp-sweep';
const CHECK = ' Check your submissions on Codeforces before you submit again.';

/* ---------- stored jobs ---------- */

let chain = Promise.resolve();
/** Runs one state change at a time. */
function locked(fn) {
  const run = chain.then(fn);
  chain = run.catch(() => {});
  return run;
}

async function allJobs() {
  const all = await chrome.storage.session.get(null);
  return Object.entries(all).filter(([k]) => k.startsWith('job:')).map(([, v]) => v);
}
const save = (job) => chrome.storage.session.set({ [`job:${job.id}`]: job });
const jobId = (sender, reqId) => `${sender.tab.id}:${sender.documentId}:${typeof reqId}:${reqId}`;
const getJob = async (id) => (await chrome.storage.session.get(`job:${id}`))[`job:${id}`];
const jobForTab = async (tabId) => (await allJobs()).find((j) => j.state === 'active' && j.tabId === tabId);

/* ---------- talking to the app page ---------- */

function toBridge(job, msg) {
  return chrome.tabs.sendMessage(job.appTabId, { to: 'bridge', reqId: job.reqId, ...msg }, { documentId: job.appDocId })
    .catch(() => {}); // the bridge polls, so nothing is lost
}
const progress = (job, message) => toBridge(job, { kind: 'progress', message });

/** Stores the answer first, then delivers it and tidies up. */
async function finish(job, reply, { close = true } = {}) {
  const tabId = job.tabId;
  Object.assign(job, { state: 'done', doneAt: Date.now(), reply, closeTab: close && tabId != null });
  delete job.source;
  await save(job);
  toBridge(job, { kind: 'done', reply }); // not awaited: a frozen app page must not hold up other jobs
  if (job.closeTab) await closeTab(job);
}
const fail = (job, code, error, opts) => finish(job, { ok: false, code, error }, opts);

async function closeTab(job) {
  try {
    const tab = await chrome.tabs.get(job.tabId);
    if (tab.url?.startsWith(`${CF_ORIGIN}/`) || tab.pendingUrl?.startsWith(`${CF_ORIGIN}/`)) { // not if the person took the tab elsewhere
      if (tab.active) await chrome.tabs.update(job.appTabId, { active: true }).catch(() => {});
      await chrome.tabs.remove(job.tabId);
    }
  } catch { /* already closed */ }
  job.closeTab = false;
  await save(job);
}

/* ---------- running a job ---------- */

async function start(req, sender) {
  const checked = validateRequest(req);
  if (!checked.ok) return { reply: { ok: false, code: 'unknown', error: checked.error } };
  const id = jobId(sender, req.reqId);
  const known = await getJob(id);
  if (known) return known.state === 'done' ? { reply: known.reply } : { running: true };

  const active = (await allJobs()).filter((j) => j.state === 'active');
  if (req.type === 'submit' && active.some((j) => j.type === 'submit')) {
    return { reply: { ok: false, code: 'unknown', error: 'Another submission is still in progress.' } };
  }
  if (active.length >= 6) return { reply: { ok: false, code: 'unknown', error: 'Too many requests at once. Wait a moment and try again.' } };

  const job = {
    ...checked.job, id, state: 'active', appTabId: sender.tab.id, appDocId: sender.documentId,
    tabId: null, target: 0, attempt: 1, waiting: null, clicked: false, deadline: Date.now() + AUTO_MS,
  };
  await save(job);
  await chrome.alarms.create(ALARM, { periodInMinutes: 0.5 });
  try {
    const tab = await chrome.tabs.create({
      url: targetsFor(job)[0], active: false, windowId: sender.tab.windowId, openerTabId: sender.tab.id,
    });
    job.tabId = tab.id;
    await save(job);
  } catch {
    await fail(job, 'unknown', 'The Codeforces tab could not be opened.');
    return { reply: job.reply };
  }
  progress(job, job.type === 'submit' ? 'Opening the Codeforces submit page.' : 'Getting the statement from Codeforces.');
  return { running: true };
}

/** Records the move before making it, so a repeated report from the old page is recognised. */
async function navigate(job, url) {
  job.attempt += 1;
  job.url = url;
  if (job.attempt > 8) return fail(job, job.waiting ?? 'unknown', 'Codeforces kept sending the tab to another page.', { close: false });
  if (!job.waiting) job.deadline = Date.now() + AUTO_MS;
  await save(job);
  await chrome.tabs.update(job.tabId, { url }).catch(() => {});
}

async function askPerson(job, code, message) {
  const first = job.waiting !== code;
  if (!job.personDeadline) job.personDeadline = Date.now() + PERSON_MS;
  job.waiting = code;
  job.deadline = job.personDeadline;
  await save(job);
  if (!first) return;
  progress(job, message);
  const tab = await chrome.tabs.update(job.tabId, { active: true }).catch(() => null);
  if (tab) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
}

function stopWaiting(job) {
  if (!job.waiting) return;
  job.waiting = null;
  job.personDeadline = null;
  job.deadline = Date.now() + AUTO_MS;
}

function nextStep(job, url) {
  const base = { attempt: job.attempt, contestId: job.contestId, index: job.index };
  if (job.type === 'statement') return { step: 'statement', ...base };
  if (job.clicked) return { step: 'observe', landed: isSubmissionsPage(url, job.contestId), ...base };
  return { step: 'submit', source: job.source, language: job.language, ...base };
}

const MSG = {
  challenge: 'Codeforces is showing a security check. Please complete it in the Codeforces tab.',
  login: 'You are signed out of Codeforces. Please sign in, in the Codeforces tab.',
  captcha: 'Codeforces wants you to complete a check on the submit form. Your code will be sent after that.',
};

async function onReport(job, m, sender) {
  if (m.attempt !== job.attempt) { // a repeat from a page we already decided to leave
    if (job.url && !job.clicked) await chrome.tabs.update(job.tabId, { url: job.url }).catch(() => {});
    return;
  }
  const targets = targetsFor(job);
  const tryNext = async () => {
    if (job.waiting === 'login_required') { // signed in, but landed on some other page
      stopWaiting(job);
      return navigate(job, targets[job.target]);
    }
    stopWaiting(job);
    if (job.target + 1 < targets.length) {
      job.target += 1;
      return navigate(job, targets[job.target]);
    }
    return job.type === 'statement'
      ? fail(job, 'not_found', `Problem ${job.contestId}${job.index} was not found on Codeforces.`)
      : fail(job, 'form_changed', 'The Codeforces submit form was not found. Nothing was submitted.', { close: false });
  };

  switch (m.event) {
    case 'challenge': return askPerson(job, 'challenge', MSG.challenge);
    case 'captcha': return askPerson(job, 'challenge', MSG.captcha);
    case 'fetch_challenge': // load the page again, so that the check is shown to the person
      await askPerson(job, 'challenge', MSG.challenge);
      return navigate(job, targets[job.target]);
    case 'login':
      if (job.clicked) return fail(job, 'login_required', `Codeforces asked you to sign in after Submit was pressed.${CHECK}`, { close: false });
      if (job.type === 'statement' && job.target + 1 < targets.length && !job.waiting) return tryNext();
      return askPerson(job, 'login_required', MSG.login);
    case 'logged_out':
      if (job.type !== 'submit' || job.clicked) return;
      if (job.loginShown) return askPerson(job, 'login_required', MSG.login); // never loop between pages
      job.loginShown = true;
      await askPerson(job, 'login_required', MSG.login);
      return navigate(job, loginUrl(targets[job.target]));
    case 'form_found': stopWaiting(job); return save(job);
    case 'missing': case 'no_form': return job.clicked ? undefined : tryNext();
    case 'statement':
      if (job.type === 'statement' && m.data) await finish(job, { ok: true, data: m.data });
      return;
    case 'person_submitted':
      if (job.type !== 'submit' || job.clicked) return;
      return markClicked(job, m.nonce);
    case 'form_changed': case 'not_clicked':
      return fail(job, 'form_changed', `${m.error} Nothing was submitted.`, { close: false });
    case 'submitted':
      if (job.clicked && isSubmissionsPage(sender.url, job.contestId)) await finish(job, { ok: true, data: { submitted: true } });
      return;
    case 'rejected':
      if (job.clicked) await fail(job, 'rejected', String(m.error).slice(0, 500));
      return;
    case 'unclear':
      return fail(job, 'unknown', `Codeforces did not confirm the submission.${CHECK}`, { close: false });
    case 'error':
      return fail(job, 'unknown', `Something went wrong on the Codeforces page: ${String(m.error).slice(0, 200)}.${job.clicked ? CHECK : ''}`,
        { close: job.type === 'statement' });
  }
}

async function markClicked(job, nonce) {
  stopWaiting(job);
  Object.assign(job, { clicked: true, clickNonce: nonce, deadline: Date.now() + AUTO_MS });
  await save(job);
}

/** Runs in the page's own world, where the ACE editor object lives. source null = only read. */
function aceInPage(source) {
  const el = document.querySelector('form.submit-form .ace_editor, form .ace_editor');
  if (!el) return { present: false };
  const editor = el.env?.editor ?? (window.ace ? window.ace.edit(el) : null);
  if (!editor) return { present: true, value: null };
  if (source !== null) editor.setValue(source, -1);
  return { present: true, value: editor.getValue() };
}

async function ace(job, source) {
  const run = chrome.scripting.executeScript({
    target: { tabId: job.tabId }, world: 'MAIN', func: aceInPage, args: [source], injectImmediately: true,
  });
  const late = new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 5000));
  const [{ result }] = await Promise.race([run, late]);
  return !result.present || result.value?.replace(/\r\n?/g, '\n') === job.source;
}

async function onCodeforcesMessage(m, sender) {
  const job = await jobForTab(sender.tab.id);
  if (!job) return { step: 'none' };
  if (m.kind === 'ready') return nextStep(job, sender.url);
  if (m.kind === 'report') { await onReport(job, m, sender); return { ok: true }; }
  if (job.type !== 'submit') return { ok: false };
  if (m.kind === 'ace') return { ok: !job.clicked && await ace(job, job.source).catch(() => false) };
  if (m.kind === 'claim') {
    // The same page may ask again if our answer was lost; it presses the button once at most.
    if (job.clicked) return { go: job.clickNonce === m.nonce };
    if (Date.now() > job.deadline) return { go: false };
    if (!await ace(job, null).catch(() => false)) return { go: false, retry: true };
    await markClicked(job, m.nonce);
    progress(job, 'Submitting to Codeforces.');
    return { go: true };
  }
  return { ok: false };
}

async function onAppMessage(m, sender) {
  if (m.kind === 'start') return start(m.req, sender);
  if (m.kind === 'poll') {
    await sweep();
    const job = await getJob(jobId(sender, m.reqId));
    if (!job) return { missing: true };
    if (job.state === 'done') return { reply: job.reply };
    inject(job.tabId);
    return { running: true };
  }
  if (m.kind === 'init') await dropJobs((j) => j.appTabId === sender.tab.id && j.appDocId !== sender.documentId);
  return { ok: true };
}

/** The app page went away: stop what it asked for, unless Submit was already pressed. */
async function dropJobs(match) {
  for (const job of await allJobs()) {
    if (job.state === 'active' && !job.clicked && match(job)) await fail(job, 'unknown', 'The app page was closed.');
  }
}

async function sweep() {
  const now = Date.now();
  const jobs = await allJobs();
  let left = jobs.length;
  for (const job of jobs) {
    if (job.state === 'done') {
      if (job.closeTab) await closeTab(job);
      if (now - job.doneAt > KEEP_MS) { await chrome.storage.session.remove(`job:${job.id}`); left--; }
    } else if (job.tabId == null) { // the worker was stopped while opening the tab
      await fail(job, 'unknown', 'The browser interrupted the request. Nothing was submitted. Try again.');
    } else if (now > job.deadline) {
      if (job.clicked) await fail(job, 'timeout', `Codeforces did not answer in time after Submit was pressed.${CHECK}`, { close: false });
      else if (job.waiting === 'login_required') await fail(job, 'login_required', 'You did not sign in to Codeforces within 5 minutes. Nothing was submitted.', { close: false });
      else if (job.waiting) await fail(job, 'challenge', 'The check on Codeforces was not completed within 5 minutes.', { close: false });
      else await fail(job, 'timeout', 'Codeforces did not answer in time.');
    }
  }
  if (!left) await chrome.alarms.clear(ALARM);
}

/** Loads the content script into a tab we opened. It ignores being loaded twice into one page. */
function inject(tabId) {
  chrome.scripting.executeScript({ target: { tabId }, files: ['helper/cf-parse.js', 'helper/cf-form.js', 'helper/cf-content.js'] })
    .catch(() => {}); // the page was replaced meanwhile; the next event covers it
}

/* ---------- events ---------- */

chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (m?.to !== 'worker') return;
  const handler = isAppSender(sender, chrome.runtime.id) ? onAppMessage
    : isCodeforcesSender(sender, chrome.runtime.id) ? onCodeforcesMessage : null;
  if (!handler) return;
  locked(() => handler(m, sender)).then(reply, () => reply(null));
  return true;
});

chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (!change.status) return;
  locked(async () => { if (await jobForTab(tabId)) inject(tabId); });
});

chrome.tabs.onRemoved.addListener((tabId) => locked(async () => {
  await dropJobs((j) => j.appTabId === tabId);
  const job = await jobForTab(tabId);
  if (!job) return;
  const code = job.clicked || !job.waiting ? 'unknown' : job.waiting;
  await fail(job, code, `The Codeforces tab was closed too early.${job.clicked ? CHECK : job.type === 'submit' ? ' Nothing was submitted.' : ''}`, { close: false });
}));

chrome.alarms.onAlarm.addListener((a) => { if (a.name === ALARM) locked(sweep); });
