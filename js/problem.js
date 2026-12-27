import { api, get } from './api.js';
import { app, saveSettings } from './state.js';
import { codeforcesJudge } from './cf-judge.js';
import { copyButton, fill, h, select, store } from './dom.js';
import { createEditor, STARTER } from './editor.js';
import { isFinal, isSending, onSubmission, pickUp, submissionFor, submit, watch } from './submit.js';
import { readDraft, saverFor } from './drafts.js';
import { renderMath } from './math.js';
import { sanitize } from './sanitize.js';
import { compilerSteps, STD } from './setup.js';
import { splitter } from './split.js';
import { summarizeSamples } from './sample-summary.js';

const SHOW_LIMIT = 20000;

// `judge` holds everything that depends on where the problem comes from (see cf-judge.js).
export function problemView(id, judge = codeforcesJudge) {
  const el = h('div', { class: 'problem' }, h('p', { class: 'pad muted' }, 'Loading'));
  let gone = false;
  let screen = null;

  async function load() {
    fill(el, h('p', { class: 'pad muted' }, 'Loading'));
    try {
      await saverFor(id).running; // a save from the last visit may still be on its way
      const data = await judge.load(id);
      if (gone) return;
      screen = build(el, data, judge);
    } catch (e) {
      if (gone) return;
      fill(el, h('div', { class: 'pad' },
        h('h1', null, `Problem ${id}`),
        h('p', { class: 'bad' }, judge.loadError(e)),
        h('div', { class: 'pair' }, h('button', { type: 'button', onclick: load }, 'Try again'), h('a', { href: judge.back }, 'Back to your list'))));
    }
  }
  return {
    el,
    mounted() { window.scrollTo(0, 0); load(); },
    onState(state, changed) { screen?.onState(state, changed); },
    destroy() { gone = true; screen?.destroy(); },
  };
}

function build(root, data, judge) {
  const { problem } = data;
  const id = problem.id;
  let statement = data.statement;
  let submissions = data.submissions; // null while the judge has not told us
  let submissionsNote = 'Loading';
  const { helper } = judge;
  let compiler = null;
  let gone = false;
  let fetching = false;
  let reading = false;
  const own = { key: `cfp:samples:${id}` };
  own.list = (store.get(own.key) || []).filter((s) => typeof s?.input === 'string' && typeof s?.output === 'string');

  // ---- left: statement ----
  const statementBox = h('div', { class: 'statement' });
  const samplesBox = h('section', { class: 'samples', 'aria-label': 'Samples' });
  const filesBox = h('section', { class: 'files', 'aria-label': 'Files of this problem', hidden: true });
  const subsBox = h('section', { class: 'submissions', 'aria-label': 'Your submissions' });
  const limits = h('p', { class: 'limits muted' });
  const tagList = judge.tags?.(problem);
  const tags = tagList && h('div', { class: 'tags', id: 'tags', hidden: true }, tagList);
  const tagsName = judge.tagsName ?? 'tags';
  const tagButton = tags && h('button', { type: 'button', class: 'small', 'aria-expanded': 'false', 'aria-controls': 'tags', onclick: () => {
    tags.hidden = !tags.hidden;
    tagButton.textContent = `${tags.hidden ? 'Show' : 'Hide'} ${tagsName}`;
    tagButton.setAttribute('aria-expanded', String(!tags.hidden));
  } }, `Show ${tagsName}`);
  const heading = h('h1');

  // Messages go above the statement, so a failed refresh does not take away the one we have.
  const statementNote = h('div', { class: 'statement-note', hidden: true });
  const say = (...message) => { statementNote.hidden = false; fill(statementNote, message); };
  const refetch = h('button', { type: 'button', class: 'small refetch', hidden: true, onclick: () => { left.scrollTo(0, 0); fetchStatement(); } }, 'Fetch the statement again');

  const left = h('div', { class: 'left', tabindex: 0, role: 'region', 'aria-label': 'Problem statement' },
    h('header', null,
      heading,
      h('p', { class: 'meta' }, judge.facts(problem),
        h('a', { href: problem.url, target: '_blank', rel: 'noopener noreferrer' }, `Open on ${judge.name}`), tagButton),
      limits, tags),
    statementNote, statementBox, samplesBox, filesBox, subsBox, refetch);
  let pdf = null;

  function drawStatement() {
    heading.textContent = judge.heading(problem, statement);
    document.title = `${judge.pageTitle(problem, statement)} - CF Practice`;
    statementNote.hidden = true;
    refetch.hidden = !statement;
    limits.textContent = statement?.timeLimit ? `Time limit ${statement.timeLimit}. Memory limit ${statement.memoryLimit}.` : '';
    if (!statement) return;
    const files = judge.extras?.(statement);
    filesBox.hidden = !files;
    if (files) fill(filesBox, files);
    pdf?.destroy();
    pdf = null;
    const body = sanitize(statement.html);
    judge.arrange?.(body);
    renderMath(body);
    fill(statementBox, body);
    if (statement.pdf) {
      const view = pdf = judge.showPdf(statement.pdf);
      statementBox.append(view.el);
      view.ready.then(() => readPdf(view)).catch(() => {}); // the statement shows first
      view.ready.catch((e) => { if (!gone && pdf === view) view.el.replaceWith(h('p', { class: 'bad' }, `The PDF could not be shown. ${e.message}`)); });
    }
  }

  // Also for statements that were kept before the app could do this.
  async function readPdf(view) {
    const better = !gone && pdf === view && await judge.samplesFromPdf?.(statement, view);
    if (!better || gone) return;
    statement = better;
    drawSamples();
    await api('PUT', `/api/statement/${id}`, better); // when this fails, they are read again next time
  }

  // The starting code of a problem can come with its statement. It never replaces code of the person.
  function useStarter() {
    const code = judge.starter?.(statement) ?? (judge.waitsForStarter && statement ? STARTER : null);
    if (editor && code && untouched !== null && editor.text() === untouched) {
      untouched = code;
      editor.set(code);
    }
    const note = judge.startNote?.();
    startNote.hidden = !note;
    startNote.textContent = note || '';
  }

  async function fetchStatement() {
    if (fetching) return;
    fetching = true;
    const note = h('p', { class: 'muted', role: 'status' }, helper?.waiting);
    say(note);
    if (helper && !await helper.check()) {
      fetching = false;
      if (!gone) say(helper.steps(), !statement && h('p', { class: 'muted' }, helper.without));
      return;
    }
    note.textContent = `Getting the statement from ${judge.name}.`;
    try {
      const { statement: got, submissions: list } = await judge.fetchStatement(problem, (m) => { note.textContent = m; });
      let saveError = null;
      try { await api('PUT', `/api/statement/${id}`, got); } catch (e) { saveError = e; }
      if (gone) return;
      statement = got;
      drawStatement();
      useStarter();
      if (saveError) say(h('p', { class: 'muted' }, `The statement was not saved for next time. ${saveError.message}`));
      drawSamples();
      if (list) showAll(list);
    } catch (e) {
      if (gone) return;
      if (!submissions) { submissionsNote = 'They could not be loaded.'; drawSubmissions(); }
      say(h('p', { class: 'bad', role: 'status' }, judge.statementError(e)), h('button', { type: 'button', onclick: fetchStatement }, 'Try again'));
    } finally {
      fetching = false;
    }
  }

  // ---- samples ----
  const allSamples = () => [...(statement?.samples || []), ...own.list];
  const whyNoSamples = () => (allSamples().length ? null : judge.noSamples?.(problem, statement));
  let openForm = null;
  function drawSamples() {
    const given = statement?.samples.length || 0;
    const form = addForm();
    openForm = () => { form.hidden = false; addButton.hidden = true; form.elements.input.focus(); };
    const addButton = h('button', { type: 'button', class: 'small', onclick: openForm }, 'Add a sample');
    const why = whyNoSamples();
    const note = judge.samplesNote?.(statement);
    if (why) addButton.hidden = true;
    else if (!allSamples().length && !statement) { form.hidden = false; addButton.hidden = true; }
    fill(samplesBox, h('div', { class: 'row' }, h('h2', null, 'Samples'), addButton),
      !allSamples().length && !(note && !why) && h('p', { class: 'muted' }, why || (statement && judge.noSampleFiles?.(statement)) || 'No samples yet.'),
      note && h('p', { class: 'muted' }, note),
      allSamples().map((s, i) => h('div', { class: 'sample' },
        i >= given && h('div', { class: 'row' }, h('span', { class: 'muted' }, `Sample ${i + 1}, added by you`),
          h('button', { type: 'button', class: 'small', 'aria-label': `Remove sample ${i + 1}`, onclick: () => { own.list.splice(i - given, 1); store.set(own.key, own.list); drawSamples(); } }, 'Remove')),
        block('Input', s.input), s.output === null ? h('p', { class: 'muted' }, 'No expected output is given for this one.') : block('Output', s.output))),
      form);
    // Only replaces the hint shown before any run.
    if (panels.tests.dataset.kind !== 'results') showIdle();
  }
  const block = (label, text) => h('div', { class: 'io' }, h('div', { class: 'row' }, h('h3', null, label), copyButton(() => text)), h('pre', { tabindex: text.length > 400 ? 0 : null }, text.slice(0, SHOW_LIMIT)),
    text.length > SHOW_LIMIT && h('p', { class: 'muted' }, 'Only the first part is shown. Copy gives all of it.'));
  function addForm() {
    const form = h('form', { class: 'add-sample', hidden: true, onsubmit: (e) => {
      e.preventDefault();
      const v = Object.fromEntries(new FormData(form));
      if (!v.input.trim() && !v.output.trim()) { form.elements.input.focus(); return; }
      own.list.push({ input: v.input.replace(/\r\n/g, '\n'), output: v.output.replace(/\r\n/g, '\n') });
      const kept = store.set(own.key, own.list);
      drawSamples();
      if (!kept) samplesBox.append(h('p', { class: 'bad' }, 'This sample could not be saved in the browser. It will be gone after a reload.'));
    } },
      h('label', null, 'Input', h('textarea', { name: 'input', rows: 4, spellcheck: 'false' })),
      h('label', null, 'Expected output', h('textarea', { name: 'output', rows: 3, spellcheck: 'false' })),
      h('button', null, 'Add sample'));
    return form;
  }

  // ---- submissions ----
  function drawSubmissions() {
    fill(subsBox, h('h2', null, 'Your submissions'), submissions?.length
      ? h('ul', null, submissions.map((s) => h('li', null,
        h('a', { href: s.url, target: '_blank', rel: 'noopener noreferrer', class: verdictClass(s) }, verdictText(s, judge.verdictWord)),
        h('span', { class: 'muted' }, [s.createdAt != null && new Date(s.createdAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }), cost(s), s.language].filter(Boolean).join(', ')))))
      : h('p', { class: 'muted' }, submissions ? judge.noSubmissions() : submissionsNote));
  }
  function showSubmissions(list) { submissions = list; drawSubmissions(); }
  function showAll(list) { // the result page tells more than the list
    const latest = judge.addSubmission && submissionFor(id)?.submission;
    showSubmissions(isFinal(latest) ? judge.addSubmission(list, latest) : list);
  }
  async function loadSubmissions() {
    reading = true;
    try {
      const list = await judge.submissionsOf(problem);
      if (!gone) showAll(list);
    } catch (e) {
      if (gone || submissions) return;
      submissionsNote = `They could not be loaded. ${e.message}`;
      drawSubmissions();
    } finally {
      reading = false;
    }
  }

  // ---- right: editor ----
  const saver = saverFor(id);
  const draft = readDraft(id);
  const ownCode = draft ?? data.code;
  const initial = ownCode ?? judge.starter?.(statement) ?? (judge.waitsForStarter && !statement ? '' : STARTER);
  let untouched = ownCode === null ? initial : null; // the starting code, while nothing was typed
  const startNote = h('p', { class: 'start-note muted', hidden: true });
  const saved = h('span', { class: 'saved muted', role: 'status' });
  saver.onstatus = (status, kept) => {
    saved.className = `saved ${status === 'error' ? 'bad' : 'muted'}`;
    saved.textContent = { unsaved: 'Not saved yet', saving: 'Saving', saved: 'Saved',
      error: kept ? 'Not saved. Your code is kept in this browser. Trying again soon.' : 'Could not save. Copy your code before you close this page.' }[status];
  };
  // A judge may offer fewer versions than the app: then the newest of those stands in for a newer setting.
  const stds = STD.filter(([v]) => !judge.stds || judge.stds.includes(v));
  const stdFor = (v) => (stds.some(([x]) => x === v) ? v : stds.at(-1)[0]);
  const stdPicker = select({ 'aria-label': 'C++ version', onchange: async () => {
    try { await saveSettings({ std: stdPicker.value }); } catch (e) { saved.className = 'saved bad'; saved.textContent = `The C++ version was not saved. ${e.message}`; }
  } }, stds, stdFor(app.state?.settings.std));
  let editor = null;
  const editorBox = h('div', { class: 'editor' }, startNote);

  const runButton = h('button', { type: 'button', title: 'Ctrl+Enter', onclick: () => runSamples() }, 'Run samples');
  const submitButton = h('button', { type: 'button', class: 'primary', title: 'Ctrl+Shift+Enter', onclick: (e) => onSubmit(e) }, 'Submit');

  // ---- bottom panel ----
  const customInput = h('textarea', { rows: 5, spellcheck: 'false', 'aria-label': 'Custom input', oninput: () => { store.set(`cfp:custom:${id}`, customInput.value); } });
  customInput.value = store.get(`cfp:custom:${id}`) || '';
  const customButton = h('button', { type: 'button', onclick: () => runCustom() }, 'Run this input');
  const customOut = h('div');
  // Screen readers hear the headline only, not whole outputs.
  const spoken = h('p', { class: 'visually-hidden', role: 'status' });
  const announce = (box) => {
    const text = box.querySelector('.headline, summary, p')?.textContent || '';
    if (spoken.textContent !== text) spoken.textContent = text;
  };
  const panels = {
    tests: h('div'),
    custom: h('div', null, customInput, customButton, customOut),
    submission: h('div'),
  };
  const tabNames = { tests: 'Samples', custom: 'Custom input', submission: 'Submission' };
  const tabs = {};
  for (const [name, label] of Object.entries(tabNames)) {
    tabs[name] = h('button', { type: 'button', role: 'tab', id: `tab-${name}`, 'aria-controls': `panel-${name}`, onclick: () => showTab(name), onkeydown: (e) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (!step) return;
      const names = Object.keys(tabNames);
      const next = names[(names.indexOf(name) + step + names.length) % names.length];
      showTab(next);
      tabs[next].focus();
    } }, label);
    Object.assign(panels[name], { id: `panel-${name}`, className: 'panel' });
    panels[name].setAttribute('role', 'tabpanel');
    panels[name].setAttribute('aria-labelledby', `tab-${name}`);
  }
  function showTab(name) {
    for (const n of Object.keys(tabs)) {
      tabs[n].setAttribute('aria-selected', String(n === name));
      tabs[n].tabIndex = n === name ? 0 : -1;
      panels[n].hidden = n !== name;
    }
  }
  function showIdle() {
    panels.tests.dataset.kind = 'idle';
    const n = allSamples().length;
    if (compiler && !compiler.found) fill(panels.tests, compilerSteps(recheckCompiler));
    else {
      const why = whyNoSamples();
      const focused = panels.tests.contains(document.activeElement) && document.activeElement.textContent; // "Run samples" draws this again
      fill(panels.tests, h('p', { class: 'muted' }, n ? `Run your code on ${n === 1 ? 'the sample' : `the ${n} samples`} with Ctrl+Enter.` : why || 'Add a sample on the statement side, or use Custom input.'),
        !n && h('div', { class: 'pair' }, !why && h('button', { type: 'button', onclick: () => openForm() }, 'Add a sample'),
          h('button', { type: 'button', onclick: () => { showTab('custom'); customInput.focus(); } }, 'Use custom input')));
      if (focused) [...panels.tests.querySelectorAll('button')].find((b) => b.textContent === focused)?.focus();
    }
  }
  async function recheckCompiler() {
    compiler = await get('/api/compiler?refresh=1');
    if (compiler.found && !gone) showIdle();
    return compiler;
  }

  let running = false;
  async function run(out, tests) {
    if (running) return;
    if (!editor.text().trim()) return fill(out, h('p', { class: 'bad' }, 'The editor is empty.'));
    running = true;
    out.dataset.kind = 'results';
    runButton.disabled = customButton.disabled = true;
    fill(out, h('p', { class: 'muted' }, 'Compiling and running'));
    try {
      const grader = judge.prepareRun?.(editor.text());
      const result = await api('POST', '/api/run', { id, source: editor.text(), std: stdPicker.value, tests, ...(grader && { grader }),
        timeLimitMs: statement?.timeLimitMs || judge.defaultLimits.timeLimitMs, memoryLimitMb: statement?.memoryLimitMb || judge.defaultLimits.memoryLimitMb });
      // A missing compiler is reported as a compile error, so ask before showing it as one.
      if (result.stage === 'compile' && !result.ok) compiler = await get('/api/compiler').catch(() => compiler);
      if (!gone) drawResult(out, result, tests);
    } catch (e) {
      if (!gone) fill(out, h('p', { class: 'bad' }, e.message));
    } finally {
      running = false;
      if (!gone) announce(out);
      runButton.disabled = customButton.disabled = false;
    }
  }
  function runSamples() {
    showTab('tests');
    const tests = allSamples().map((s) => ({ input: s.input, ...(s.output !== null && { expected: s.output }) }));
    if (!tests.length) return showIdle();
    run(panels.tests, tests);
  }
  function runCustom() { showTab('custom'); run(customOut, [{ input: customInput.value }]); }

  function drawResult(out, r, tests) {
    if (r.stage === 'compile' && !r.ok) {
      if (compiler && !compiler.found) return fill(out, compilerSteps(recheckCompiler));
      return fill(out, h('p', { class: 'headline bad' }, 'Compile error'), compileOutput(r.compileOutput, editor.goTo, judge.ownFiles?.()));
    }
    const { passed, count, told, failures } = summarizeSamples(r.results, tests);
    const expected = (x, i) => (tests[x.index] || tests[i]).expected != null;
    const judged = out === panels.tests && count > 0;
    const words = { ...RUN_WORDS, ...judge.runWords?.() };
    const several = out === panels.tests && tests.length > 1;
    // The browser version lets a program open files, so its samples can pass where the judge would see no output.
    const files = judge.runNote ? [] : [...new Set(r.results.flatMap((x) => x.opened ?? []))].filter((n) => /(^|[^a-z])(in|out)(put)?([^a-z]|$)/i.test(n));
    const note = (passed < count || !judged || told) && judge.runNote?.({ judged, told });
    const summary = [
      judged && `${passed} of ${count} ${count === 1 ? 'sample' : 'samples'} passed${failures.length ? '.' : ''}`,
      out === panels.tests && failures.length > 0 &&
        `Sample runtime failures: ${failures.map(([status, total]) => `${total} ${RUN_WORDS[status]}`).join(', ')}.`,
    ].filter(Boolean).join(' ');
    fill(out,
      summary && h('p', { class: `headline ${passed === count && !failures.length ? 'good' : 'bad'}` }, summary),
      note && h('p', { class: 'muted' }, note),
      files.length > 0 && h('p', { class: 'muted' }, `Your program opens ${files.join(' and ')}. Leave that out before you submit, unless the statement names ${files.length === 1 ? 'this file' : 'these files'}.`),
      r.results.map((x, i) => {
        const test = tests[x.index] || tests[i];
        const extra = x.status === 'crashed' && x.exitCode != null ? `, exit code ${x.exitCode}` : '';
        const title = `${judged || several ? `Sample ${i + 1}: ` : ''}${(expected(x, i) ? words : { ...words, failed: RUN_WORDS.failed })[x.status] || x.status}${extra}`;
        return h('details', { class: 'result', open: !judged || x.status !== 'passed' || tests.length === 1 },
          h('summary', null, h('span', { class: x.status === 'passed' ? 'good' : x.status === 'ran' ? null : 'bad' }, title), h('span', { class: 'muted' }, ` ${Math.round(x.timeMs)} ms`)),
          h('div', { class: 'cols' }, judged && output('Input', test.input), test.expected !== undefined && output('Expected', test.expected), output(judged ? 'Got' : 'Output', x.stdout)),
          x.stderr && output('Error output', x.stderr),
          x.files?.map((f) => output(f.name, f.text)));
      }),
      r.compileOutput?.trim() && h('details', { class: 'result' }, h('summary', null, 'Compiler warnings'), compileOutput(r.compileOutput, editor.goTo, judge.ownFiles?.())));
  }

  // ---- submit ----
  let preparing = false; // between the click and the hand-over to the judge
  async function onSubmit(event) {
    if (isSending() || preparing || !event.isTrusted) return;
    const source = editor.text();
    showTab('submission');
    if (!source.trim()) return fill(panels.submission, h('p', { class: 'bad' }, 'The editor is empty, so there is nothing to submit.'));
    if (helper) {
      preparing = true;
      updateSubmitButton();
    }
    if (saver.dirty) saver.flush();
    if (helper) {
      fill(panels.submission, h('p', { class: 'muted' }, helper.waiting));
      const connected = await helper.check();
      preparing = false;
      if (!connected || gone) {
        if (!gone) { updateSubmitButton(); fill(panels.submission, helper.steps(), byHand(source)); }
        return;
      }
    }
    submit(event, judge, problem, source, judge.submitLanguage());
  }
  const byHand = (source) => h('p', { class: 'muted by-hand' }, 'Or submit by hand: ', copyButton(() => source ?? editor.text(), 'Copy code'), ' ',
    h('a', { href: judge.submitPage(problem), target: '_blank', rel: 'noopener noreferrer' }, 'Open the submit page'));
  function updateSubmitButton() {
    submitButton.disabled = isSending() || preparing;
    submitButton.textContent = submitButton.disabled ? 'Submitting' : `Submit as ${judge.submitLanguage()}`;
  }
  function drawSubmission(run) {
    const p = panels.submission;
    if (!run) return fill(p, h('p', { class: 'muted' }, 'Submit with Ctrl+Shift+Enter. The verdict appears here.'));
    const mine = h('a', { href: judge.mySubmissions(problem), target: '_blank', rel: 'noopener noreferrer' }, `Check your submissions on ${judge.name}`);
    if (run.phase === 'sending') return fill(p, h('p', { class: 'headline' }, 'Submitting'), h('p', null, run.message));
    if (run.phase === 'failed') return fill(p, h('p', { class: 'headline bad' }, 'Not submitted'), h('p', null, judge.submitError(run)), judge.offerByHand && byHand());
    const s = run.submission;
    const uncertain = run.uncertain && !s;
    fill(p,
      uncertain && h('div', { class: 'warning' },
        h('p', { class: 'headline bad' }, run.code === 'timeout' ? `No answer from ${judge.name} in time` : 'Something went wrong while submitting'),
        h('p', null, 'Your code may have been submitted anyway. Check before you submit again. ', mine),
        run.code !== 'timeout' && run.error && h('p', { class: 'muted' }, judge.doubt ? judge.doubt(run.error) : run.error)),
      s ? [h('p', { class: `headline ${verdictClass(s)}` }, verdictText(s, judge.verdictWord)),
        run.uncertain && h('p', { class: 'warning' }, `Sending ended with an error. This is the newest submission ${judge.name} shows for this problem, and it may not be the one sent from here. `, mine),
        h('p', { class: 'muted' }, [cost(s), s.language].filter(Boolean).join(', '), ' ', h('a', { href: s.url, target: '_blank', rel: 'noopener noreferrer' }, 'Open submission')),
        s.verdict === 'COMPILATION_ERROR' && s.compileOutput?.trim() && compileOutput(s.compileOutput, editor.goTo)]
        : run.phase === 'watching' && h('p', uncertain ? { class: 'muted' } : { class: 'headline' }, uncertain ? 'Looking for the submission.' : 'Submitted. Waiting for the verdict.'),
      run.phase === 'gave-up' && [h('p', null, run.paused ? 'The score of your last submission was not read yet. ' : s ? `${judge.name} is still judging. ` : 'The submission has not shown up yet. ', !uncertain && mine),
        h('button', { type: 'button', onclick: () => watch(run) }, 'Check the verdict again')],
      run.watchError && h('p', { class: 'bad' }, run.watchError));
  }

  // ---- put it together ----
  const rightBox = h('div', { class: 'right' });
  const lower = h('div', { class: 'lower' }, h('div', { class: 'tablist', role: 'tablist', 'aria-label': 'Results' }, Object.values(tabs)), Object.values(panels));
  rightBox.append(
    h('div', { class: 'toolbar' }, stdPicker, saved, spoken, h('span', { class: 'spacer' }), runButton, submitButton),
    editorBox, splitter(rightBox, { prop: '--editor', vertical: false, label: 'Resize the editor', initial: 58, min: 20, max: 85 }), lower);
  const split = h('div', { class: 'split' });
  split.append(left, splitter(split, { prop: '--left', vertical: true, label: 'Resize the statement', initial: 46, min: 20, max: 75 }), rightBox);
  fill(root, split);

  editor = createEditor(editorBox, initial, (text) => saver.change(text));
  if (draft !== null && draft !== data.code) saver.change(draft); // left over from a save that failed
  else if (data.code !== null) saved.textContent = 'Saved';

  useStarter();
  showTab(submissionFor(id) ? 'submission' : 'tests');
  drawSubmission(submissionFor(id));
  updateSubmitButton();
  drawSamples();
  drawSubmissions();
  drawStatement();
  if (!statement) fetchStatement();
  else if (!submissions) loadSubmissions();
  get('/api/compiler').then((c) => { compiler = c; if (!gone && panels.tests.dataset.kind === 'idle') showIdle(); }).catch(() => {});

  const offSubmission = onSubmission((run, list) => {
    updateSubmitButton();
    if (run.id !== id) return;
    // An answer about an earlier submission must not cover the current one.
    if (judge.addSubmission && submissionFor(id) !== run) {
      if (run.submission) showSubmissions(judge.addSubmission(submissions, run.submission));
      return;
    }
    drawSubmission(run);
    announce(panels.submission);
    if (run.submission && judge.addSubmission) {
      showSubmissions(judge.addSubmission(list || submissions, run.submission));
      if (run.phase === 'done' && submissions.some((s) => !isFinal(s))) loadSubmissions();
    }
    else if (list) showSubmissions(list);
    if (run.phase === 'done') judge.afterVerdict?.();
  });
  pickUp(judge, problem).then((run) => { if (run && !run.paused && !gone) showTab('submission'); });
  const offReachable = judge.onReachable?.(() => { if (!statement) fetchStatement(); });
  const onKey = (e) => {
    if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || e.altKey) return;
    e.preventDefault();
    e.stopPropagation(); // the editor would add a blank line
    if (e.repeat) return;
    if (e.shiftKey) onSubmit(e);
    else if (document.activeElement === customInput) runCustom();
    else runSamples();
  };
  document.addEventListener('keydown', onKey, true);
  // Coming back from the sign-in page, or after the connection was gone.
  const onFocus = () => { if ((judge.signedOut?.() || !submissions) && !fetching && !reading) loadSubmissions(); };
  window.addEventListener('focus', onFocus);

  return {
    async onState(state, changed) {
      if (document.activeElement !== stdPicker) stdPicker.value = stdFor(state.settings.std);
      updateSubmitButton();
      if (!changed || !judge.submissionsAfterSync) return;
      try {
        const fresh = await judge.submissionsAfterSync(problem);
        if (!gone && JSON.stringify(fresh) !== JSON.stringify(submissions)) showSubmissions(fresh);
      } catch { /* the next change tries again */ }
    },
    destroy() {
      gone = true;
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('focus', onFocus);
      offSubmission();
      offReachable?.();
      pdf?.destroy();
      saver.onstatus = null;
      saver.flush();
      editor.destroy();
    },
  };
}

const RUN_WORDS = { passed: 'passed', failed: 'wrong answer', ran: 'Finished', timeout: 'time limit exceeded', crashed: 'crashed', output_limit: 'too much output' };

function output(label, text) {
  const value = String(text ?? '');
  return h('div', { class: 'out' }, h('h3', null, label),
    value === '' ? h('p', { class: 'muted' }, 'Nothing printed') : h('pre', { tabindex: 0 }, value.slice(0, SHOW_LIMIT)),
    value.length > SHOW_LIMIT && h('p', { class: 'muted' }, 'Only the first part is shown.'));
}

// Shortens g++ messages: the file path is always the same temporary file, so show "Line 3:5" and make it a jump.
// `own` are the names of the person's files, when there are others such as a grader.
function compileOutput(text, goTo, own = []) {
  const pre = h('pre', { class: 'compile', tabindex: 0 });
  for (const line of String(text || 'The compiler gave no message.').replace(/\r\n/g, '\n').slice(0, SHOW_LIMIT).split('\n')) {
    const m = /^\S.*?\.(?:cpp|cc|cxx):(\d+):(\d+): (fatal error|error|warning|note): (.*)$/.exec(line);
    if (m && (!own.length || own.some((name) => line.startsWith(`${name}:`)))) pre.append(h('button', { type: 'button', class: 'jump', onclick: () => goTo(Number(m[1]), Number(m[2])) }, `Line ${m[1]}:${m[2]}`),
      h('span', { class: m[3].includes('error') ? 'bad' : null }, ` ${m[3]}: ${m[4]}`), '\n');
    else pre.append(`${line}\n`);
  }
  return pre;
}

const VERDICTS = {
  OK: 'Accepted', WRONG_ANSWER: 'Wrong answer', TIME_LIMIT_EXCEEDED: 'Time limit exceeded', MEMORY_LIMIT_EXCEEDED: 'Memory limit exceeded',
  RUNTIME_ERROR: 'Runtime error', COMPILATION_ERROR: 'Compilation error', CHALLENGED: 'Hacked', IDLENESS_LIMIT_EXCEEDED: 'Idleness limit exceeded',
  PRESENTATION_ERROR: 'Presentation error', PARTIAL: 'Partial', SKIPPED: 'Skipped', REJECTED: 'Rejected', OUTPUT_LIMIT_EXCEEDED: 'Output limit exceeded',
};
const ON_TEST = new Set(['WRONG_ANSWER', 'TIME_LIMIT_EXCEEDED', 'MEMORY_LIMIT_EXCEEDED', 'RUNTIME_ERROR', 'IDLENESS_LIMIT_EXCEEDED', 'PRESENTATION_ERROR', 'OUTPUT_LIMIT_EXCEEDED']);
function verdictText(s, wordOf) {
  if (!isFinal(s)) return s.passedTestCount ? `Judging, ${s.passedTestCount} tests passed` : /\d/.test(s.status) ? `Judging (${s.status.toLowerCase()})` : 'Judging';
  const word = wordOf?.(s) || VERDICTS[s.verdict] || s.verdict.toLowerCase().replaceAll('_', ' ');
  const test = s.failedTest ?? (s.passedTestCount != null ? s.passedTestCount + 1 : null);
  return ON_TEST.has(s.verdict) && test != null ? `${word} on test ${test}` : word;
}
const verdictClass = (s) => (!isFinal(s) || s.verdict === 'UNREAD' ? '' : s.verdict === 'OK' ? 'good' : s.verdict === 'PARTIAL' ? 'part' : 'bad');
const cost = (s) => (isFinal(s) && s.timeMs != null ? `${s.timeMs} ms${s.memoryBytes ? `, ${Math.round(s.memoryBytes / 1024 / 1024)} MB` : ''}` : '');
