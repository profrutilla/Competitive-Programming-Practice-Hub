// Reads and fills Codeforces pages. Everything takes the document, so it can be tested without a browser.
// Classic script: adds to globalThis.CFP.
(() => {
  const CFP = (globalThis.CFP ||= {});
  const norm = (s) => s.replace(/\r\n?/g, '\n');
  const tidy = (s) => (s ?? '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();

  /** A page where Cloudflare wants something from the person, instead of the page we asked for.
   *  Ordinary pages may also load /cdn-cgi/challenge-platform/ scripts, so that alone does not count. */
  CFP.isChallenge = (doc) => {
    if (doc.querySelector('.problem-statement, form.submit-form, #pageContent')) return false;
    if (doc.querySelector('#challenge-form, #challenge-running, #challenge-stage, #challenge-error-text, #cf-error-details, script[src*="/orchestrate/"]')) return true;
    if (/^(just a moment|attention required)/i.test(tidy(doc.title))) return true;
    return Array.from(doc.scripts).some((s) => s.textContent.includes('_cf_chl_opt'));
  };

  /** False on short in-between pages ("Redirecting..."), so those are not mistaken for "not found". */
  CFP.isCodeforcesPage = (doc) => Boolean(doc.querySelector('#pageContent, #header, #footer, .menu-box'));

  CFP.isLoggedIn = (doc) => Boolean(doc.querySelector('a[href$="/logout"]'));

  CFP.errorText = (doc) => {
    const texts = Array.from(doc.querySelectorAll('span.error'), (e) => tidy(e.textContent)).filter(Boolean);
    return [...new Set(texts)].join(' ');
  };

  CFP.findForm = (doc) => {
    const usable = (f) => f.querySelector('select[name="programTypeId"]') && f.querySelector('textarea[name="source"]');
    return Array.from(doc.querySelectorAll('form.submit-form')).find(usable) ||
      Array.from(doc.forms).find(usable) || null;
  };

  const STD_ALIAS = { '0x': '11', '1y': '14', '1z': '17', '2a': '20', '2b': '23', '2c': '26' };

  /** options: [{value, text}]. Returns the option to use, or null. Never settles for another standard or compiler family. */
  CFP.chooseLanguage = (options, wanted) => {
    const list = options.filter((o) => o.value && !o.disabled).map((o) => ({ value: o.value, text: tidy(o.text) }));
    const exact = list.filter((o) => o.text.toLowerCase() === tidy(wanted).toLowerCase());
    if (exact.length === 1) return exact[0];
    const m = /(?:C|G)\+\+\s?(\d[\da-z])(?![\da-z])/i.exec(wanted);
    if (!m) return null;
    const std = STD_ALIAS[m[1].toLowerCase()] ?? m[1];
    const has = new RegExp(`(?:^|[^a-z])[CG]\\+\\+\\s?${std}(?!\\d)`, 'i');
    const found = list.filter((o) => has.test(o.text) && /GCC|G\+\+/i.test(o.text) && !/clang|visual|msvc|diagnostic/i.test(o.text));
    return found.find((o) => /-64\b|\b64[ -]?bit/i.test(o.text)) ?? found[0] ?? null;
  };

  const optionsOf = (select) => Array.from(select.options, (o) => ({ value: o.value, text: o.textContent, disabled: o.disabled }));

  function problemField(form, job, path) {
    const byIndex = form.querySelector('[name="submittedProblemIndex"]');
    if (byIndex) {
      // The letter alone says nothing about the contest, so the address must.
      if (!new RegExp(`^/(contest|gym)/${job.contestId}/submit(/|$)`).test(path)) return null;
      if (byIndex.tagName !== 'SELECT') return { el: byIndex, value: job.index };
      const want = job.index.toUpperCase();
      const hits = Array.from(byIndex.options).filter((o) => !o.disabled && o.value.toUpperCase() === want);
      return hits.length === 1 ? { el: byIndex, value: hits[0].value } : null;
    }
    const byCode = form.querySelector('[name="submittedProblemCode"]');
    return byCode ? { el: byCode, value: `${job.contestId}${job.index}` } : null;
  }

  CFP.submitButton = (form) => form.querySelector('#singlePageSubmitButton') || form.querySelector('input.submit, button.submit') ||
    form.querySelector('input[type="submit"], button[type="submit"]');

  function plan(form, job, path) {
    const contest = form.querySelector('input[name="contestId"]')?.value;
    if (contest && contest !== String(job.contestId)) return { error: 'The Codeforces form is for another contest.' };
    const problem = problemField(form, job, path);
    if (!problem) return { error: `Problem ${job.contestId}${job.index} is not on the Codeforces submit form.` };
    const lang = form.querySelector('select[name="programTypeId"]');
    const option = CFP.chooseLanguage(optionsOf(lang), job.language);
    if (!option) return { error: `Codeforces does not offer ${job.language} (GCC) on this submit form.` };
    if (!CFP.submitButton(form)) return { error: 'The Submit button was not found on the Codeforces form.' };
    return { problem, lang, option, area: form.querySelector('textarea[name="source"]') };
  }

  function set(el, value) {
    if (el.value === value) return;
    el.value = value;
    const Ev = el.ownerDocument.defaultView?.Event ?? Event;
    el.dispatchEvent(new Ev('input', { bubbles: true }));
    el.dispatchEvent(new Ev('change', { bubbles: true }));
  }

  /** Returns null when done, or a sentence saying what is wrong. The ACE editor is handled by the worker. */
  CFP.fillForm = (form, job, path) => {
    const p = plan(form, job, path);
    if (p.error) return p.error;
    set(p.problem.el, p.problem.value);
    set(p.lang, p.option.value);
    set(p.area, job.source);
    return CFP.verifyForm(form, job, path);
  };

  CFP.verifyForm = (form, job, path) => {
    const p = plan(form, job, path);
    if (p.error) return p.error;
    if (p.problem.el.value !== p.problem.value) return 'The problem could not be selected on the Codeforces form.';
    if (p.lang.value !== p.option.value) return 'The language could not be selected on the Codeforces form.';
    if (norm(p.area.value) !== norm(job.source)) return 'The code did not fit into the Codeforces form unchanged.';
    return null;
  };

  /** 'none' | 'waiting' | 'done'. Only checks whether the widget reports an answer; it never touches it. */
  CFP.captchaState = (form) => {
    const widgets = Array.from(form.querySelectorAll('.g-recaptcha, .h-captcha, .cf-turnstile, iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="challenges.cloudflare.com"], input[name="cf-turnstile-response"], textarea[name="g-recaptcha-response"], textarea[name="h-captcha-response"]'))
      .filter((w) => w.getAttribute('data-size') !== 'invisible' && !w.closest('.grecaptcha-badge, [data-size="invisible"]'));
    if (!widgets.length) return 'none';
    const answers = form.querySelectorAll('[name="cf-turnstile-response"], [name="g-recaptcha-response"], [name="h-captcha-response"]');
    return Array.from(answers).some((a) => a.value) ? 'done' : 'waiting';
  };
})();
