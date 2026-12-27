// Injected by the service worker, only into Codeforces tabs that the extension opened itself.
// It asks the worker what to do on this page, does that one step and reports back.
(() => {
  if (globalThis.__cfpRunning) return;
  globalThis.__cfpRunning = true;

  const CFP = globalThis.CFP;
  const nonce = crypto.randomUUID();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // The worker may be stopped while it handles a message. Every message is safe to repeat.
  async function send(msg) {
    for (let i = 0; i < 5; i++) {
      if (i) await sleep(400);
      try {
        const res = await chrome.runtime.sendMessage({ to: 'worker', nonce, ...msg });
        if (res) return res;
      } catch { /* try again */ }
    }
    return null;
  }

  async function waitFor(test, ms) {
    const end = Date.now() + ms;
    for (;;) {
      const v = test();
      if (v) return v;
      if (Date.now() > end) return null;
      await sleep(200);
    }
  }

  const atLogin = () => /^\/(enter|register)\b/.test(location.pathname);

  async function statement(job, report) {
    // The live page decides whether there is anything to fetch (Codeforces redirects when a problem is missing).
    const found = await waitFor(() => document.querySelector('.problem-statement') || CFP.isChallenge(document) ||
      (CFP.isCodeforcesPage(document) && document.readyState !== 'loading' && 'no'), 10000);
    if (CFP.isChallenge(document)) return report('challenge');
    if (atLogin()) return report('login');
    const path = new RegExp(`/${job.contestId}/(problem/)?${job.index}/?$`, 'i');
    if (!found || found === 'no' || !path.test(location.pathname)) return report('missing');

    const res = await fetch(location.href, { credentials: 'same-origin' });
    const html = await res.text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    if (CFP.isChallenge(doc)) return report('fetch_challenge');
    const data = res.ok ? CFP.parseStatement(doc, location.href) : null;
    if (!data) return report('missing');
    return report('statement', { data });
  }

  async function submit(job, report) {
    const form = await waitFor(() => CFP.findForm(document) || (CFP.isChallenge(document) && 'challenge'),
      CFP.isCodeforcesPage(document) ? 2000 : 10000);
    if (form === 'challenge') return report('challenge');
    if (!form) {
      if (atLogin()) return report('login');
      return report(CFP.isLoggedIn(document) ? 'no_form' : 'logged_out');
    }
    if (location.origin !== 'https://codeforces.com' || !job.paths?.includes(location.pathname.replace(/\/$/, ''))) return report('no_form');

    // If the person presses Submit themselves (for example after a captcha), that is the one submission.
    let ours = false;
    let theirs = false;
    form.addEventListener('submit', () => {
      if (ours || theirs) return;
      theirs = true;
      chrome.runtime.sendMessage({ to: 'worker', nonce, kind: 'report', attempt: job.attempt, event: 'person_submitted' }).catch(() => {});
    }, true);

    await report('form_found');

    // Let the page finish building its editor, so it cannot overwrite the code later.
    if (form.querySelector('#editor')) await waitFor(() => form.querySelector('.ace_editor'), 4000);

    let problem = null;
    for (let i = 0; i < 3; i++) {
      if (i) await sleep(500);
      if (theirs) return watch(CFP.errorText(document), report);
      problem = CFP.fillForm(form, job, location.pathname);
      if (problem) continue;
      const ace = await send({ kind: 'ace' });
      if (!ace?.ok) { problem = 'The code could not be put into the Codeforces editor.'; continue; }
      problem = CFP.fillForm(form, job, location.pathname); // the editor may have rewritten the textarea
      if (problem) continue;

      if (CFP.captchaState(form) === 'waiting' && !(await waitFor(() => CFP.captchaState(form) !== 'waiting', 3000))) {
        await report('captcha');
        while (!theirs && CFP.captchaState(form) === 'waiting') await sleep(400);
      }
      if (theirs) return watch(CFP.errorText(document), report);

      const button = await waitFor(() => { const b = CFP.submitButton(form); return b && !b.disabled ? b : null; }, 5000);
      if (!button) { problem = 'The Submit button on Codeforces stayed disabled.'; continue; }
      problem = CFP.verifyForm(form, job, location.pathname);
      if (problem) continue;

      // The worker checks the editor, records the click and only then allows it, once per job.
      const claim = await send({ kind: 'claim' });
      if (theirs) return watch('', report);
      if (!claim?.go) {
        if (claim?.retry) { problem = 'The code in the Codeforces editor did not match.'; continue; }
        return;
      }
      problem = CFP.verifyForm(form, job, location.pathname);
      if (problem || !button.isConnected || button.disabled) return report('not_clicked', { error: problem ?? 'The Codeforces form changed.' });
      const before = CFP.errorText(document);
      ours = true;
      button.click();
      return watch(before, report);
    }
    return report('form_changed', { error: problem });
  }

  /** After the click: the page normally moves on. If it stays and shows a new error, report that. */
  async function watch(before, report) {
    const text = await waitFor(() => { const t = CFP.errorText(document); return t !== before && t; }, 60000);
    if (text) await report('rejected', { error: text });
  }

  async function observe(job, report) {
    if (CFP.isChallenge(document)) return report('challenge');
    if (atLogin()) return report('login');
    if (job.landed) return report('submitted');
    const text = await waitFor(() => CFP.errorText(document), 5000);
    return text ? report('rejected', { error: text }) : report('unclear');
  }

  (async () => {
    const job = await send({ kind: 'ready' });
    if (!job) { globalThis.__cfpRunning = false; return; } // let a later injection try again
    const report = (event, extra) => send({ kind: 'report', attempt: job.attempt, event, ...extra });
    try {
      if (job.step === 'statement') await statement(job, report);
      if (job.step === 'submit') await submit(job, report);
      if (job.step === 'observe') await observe(job, report);
    } catch (e) {
      await report('error', { error: String(e?.message ?? e) });
    }
  })();
})();
