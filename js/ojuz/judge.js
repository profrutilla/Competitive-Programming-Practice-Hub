// What the problem screen needs to know about oj.uz. The shape is described in ../cf-judge.js.
import { get } from '../api.js';
import { app } from '../state.js';
import { copyButton, h, store } from '../dom.js';
import { loadProblem } from './client.js';
import { isLibrary, splitFiles, usesLibrary } from './grader.js';
import { findTask, keepVerdict, lastAccount, noteAccount } from './lists.js';
import { load as loadPdfReader, pdfView } from './pdf.js';
import { READER, findSamples } from './pdf-samples.js';
import { dropSubmission, lookAtSubmission, lookForSubmission, recoverSubmission, submitCode } from './submit.js';

const SITE = 'https://oj.uz';
const KEEP = 20;
const DAY = 24 * 60 * 60_000;
const watching = new Map(); // alias -> what is known about the tab of the newest submission

export function ojuzJudge(alias) {
  const id = `OJUZ-${alias}`;
  const page = `${SITE}/problem/view/${alias}`;
  const subsKey = `cfp:ojuz-subs:${alias}`;
  // oj.uz shows its lists of submissions only after a browser check, so the app keeps the ones it sent itself.
  // Without a score it is "not read", unless this app is still waiting for it.
  const sent = () => (store.get(subsKey) || []).filter((s) => Number.isInteger(s?.id))
    .map((s) => (s.verdict == null && s.id !== watching.get(alias)?.id ? { ...s, verdict: 'UNREAD' } : s));
  // What must not be forgotten when the app is closed or reloaded while sending.
  const noteKey = `cfp:ojuz-sending:${alias}`;
  const clearNote = (run) => { if (store.get(noteKey)?.run === run) store.remove(noteKey); };
  let place = null; // where it is in the kept lists
  let signedIn = null;
  let statement = null;

  const handIn = () => statement?.grader?.hand ?? statement?.handIn ?? [];
  const labelled = (words) => [...(place?.task.labels ?? []), ...(statement?.labels ?? [])].some((l) => words.test(l));
  const outputOnly = () => labelled(/output only/i);
  const library = () => Boolean(statement?.grader && isLibrary(statement.grader));
  // Functions to fill in, but nothing that calls them.
  const graderMissing = () => Boolean(statement?.starter && !statement.grader && !/\bmain\s*\(/.test(statement.starter));
  const cannotRun = () => (graderMissing() ? NO_GRADER : !statement?.grader && labelled(/interactive|communication/i) ? NO_JUDGE : null);

  return {
    name: 'oj.uz',
    back: '#/ojuz', // the olympiad that was open last
    defaultLimits: { timeLimitMs: 2000, memoryLimitMb: 1024 },
    stds: ['c++17', 'c++20'], // what oj.uz compiles with

    async load() {
      loadPdfReader().catch(() => {}); // most statements are PDFs; a failure shows up when one is drawn
      const [kept, { code }, found] = await Promise.all([
        get(`/api/statement/${id}`), get(`/api/code/${id}`), findTask(id)]);
      place = found;
      const account = lastAccount();
      if (account !== undefined) signedIn = account !== null;
      statement = kept.statement;
      return { problem: { name: alias, labels: [], ...found?.task, id, url: page }, statement, code, submissions: sent() };
    },
    loadError: (e) => e.message,

    heading: (problem, s) => s?.title || problem.name,
    pageTitle: (problem, s) => s?.title || problem.name,
    facts: (problem) => [
      place?.round && h('span', null, [place.round.name, problem.day].filter(Boolean).join(', ')),
      problem.labels.length > 0 && h('span', { class: 'muted' }, problem.labels.join(', ')),
      problem.status && problem.status !== 'none' && h('span', { class: { solved: 'good', partial: 'part', tried: 'bad' }[problem.status] }, `Best score ${problem.score} / ${problem.max}`),
      Number.isFinite(problem.solvedBy) && h('span', { class: 'muted' }, `Solved by ${problem.solvedBy.toLocaleString('en-US')}`)],
    noSubmissions: () => (signedIn === false
      ? ['Not signed in to oj.uz. ', link(`${SITE}/login`, 'Sign in on oj.uz'), ' to submit and to see your scores.'] : 'None sent from this app yet.'),
    noSamples: () => (outputOnly() ? 'In this problem you hand in the output files on oj.uz.' : cannotRun()),
    noSampleFiles: (s) => `oj.uz gives no sample files for this problem.${s.pdf || /<(pre|table)\b/.test(s.html) ? ' The statement shows the samples: add one here to run your code on it.' : ''}`,
    showPdf: pdfView,
    /** Most statements have their examples only in the PDF. Gives the statement with them, or null when there is nothing new. */
    async samplesFromPdf(s, view) {
      const known = s.samples.some((x) => x.output !== null) && !s.fromPdf;
      if (known || s.fromPdf?.reader === READER || s.grader || s.starter || s.handIn || s.attachmentError || outputOnly() || cannotRun()) return null;
      const { samples, doubts } = findSamples(await view.pages());
      if (statement !== s) return null; // it was fetched again meanwhile
      const old = s.fromPdf?.found ? [] : s.samples; // inputs without an answer
      return statement = { ...s, samples: samples.length ? samples : old, fromPdf: { reader: READER, found: samples.length, unclear: doubts.length } };
    },
    samplesNote(s) {
      if (!s?.fromPdf) return null;
      const { found, unclear } = s.fromPdf;
      if (!found) return 'The app could not read the examples in this PDF for certain. You can copy them from the statement with "Add a sample".';
      return `The app read ${found === 1 ? 'this sample' : 'these samples'} from the text of the PDF. If a result surprises you, compare with the statement.${
        unclear ? ' The PDF has more examples that could not be read for certain.' : ''}`;
    },
    // One old problem shows this code of the site's own, because its PDF is missing there.
    arrange(body) {
      for (const p of body.querySelectorAll('p')) if (/^\{\{viewpdf:.*\}\}$/.test(p.textContent.trim())) p.textContent = 'oj.uz has no more of this statement.';
      // The JOI problems of 2013 and 2014. An extension's own page cannot be translated by the browser, the page on oj.uz can.
      if ((body.textContent.match(/[가-힣]/g)?.length ?? 0) > 200) {
        for (const el of body.children) el.lang = 'ko';
        body.prepend(h('p', { class: 'muted' }, 'oj.uz has this statement only in Korean. To read it in English, ', link(page, 'open it on oj.uz'), ', right-click the page and choose Translate.'));
      }
    },

    /** The grader and the starting code, folded up below the samples. */
    extras(s) {
      const files = [
        ...(s.starter ? [['The code you start with', s.starter]] : []),
        ...Object.entries(s.grader?.files ?? {}).sort(([a], [b]) => /\.h/.test(b) - /\.h/.test(a)),
      ];
      const zips = s.attachments ?? [];
      if (!files.length && !zips.length && !s.attachmentError) return null;
      return [h('h2', null, 'Files of this problem'),
        s.attachmentError && h('p', { class: 'bad' }, `The attachment could not be read, so the official grader is missing here. ${s.attachmentError}`),
        files.map(([name, text]) => h('details', { class: 'file' }, h('summary', null, name),
          h('div', { class: 'row' }, h('span'), copyButton(() => text)), h('pre', { tabindex: 0 }, text))),
        zips.length > 0 && h('p', { class: 'muted' }, 'Download from oj.uz: ', zips.flatMap((z, i) => [i ? ', ' : '', link(z.url, z.name)]))];
    },

    fetchStatement: async (problem, onProgress) => {
      const got = await loadProblem(alias, onProgress);
      noteAccount(got.account);
      signedIn = got.account !== null;
      statement = got.statement;
      return { statement, submissions: sent() };
    },
    submissionsOf: async () => sent(),
    statementError: (e) => ({
      challenge: ['oj.uz wants to check your browser first. ', link(page, 'Open the problem on oj.uz'), ', wait until it shows, then try again.'],
      login_required: 'oj.uz asks you to sign in before it shows this problem. Sign in on oj.uz, then try again.',
      not_found: 'oj.uz does not have this problem.',
      timeout: 'oj.uz did not answer in time.',
    }[e.code] || `The statement could not be loaded. ${e.message}`),

    // ---- the function to fill in, and running it with the official grader ----
    starter: (s) => s?.starter ?? null,
    waitsForStarter: true,
    startNote: () => {
      if (outputOnly()) return `This problem has no function: you hand in output files on oj.uz. Write any program that makes them.${statement?.samples.length ? ' The samples here are the input files.' : ''}`;
      if (cannotRun()) return cannotRun();
      if (!statement?.starter) return null;
      if (library()) return 'Your program has its own main() and calls the functions of the header file. Here it runs with the sample library from oj.uz.';
      const names = handIn();
      return names.length > 1
        ? `Fill in the functions. The lines "// ===== name =====" divide the files ${names.join(' and ')}; leave them there. The official grader runs your code, so there is no main().`
        : 'Fill in the function. The official grader reads the input and calls it, so there is no main() and nothing to read or print.';
    },
    prepareRun(source) {
      if (graderMissing()) throw new Error(NO_GRADER);
      const names = handIn();
      if (library() && !usesLibrary(statement.grader, source)) return null;
      if (!statement?.grader) return names.length > 1 ? { sources: names, files: byName(splitFiles(source, names, { keepLines: true })) } : null;
      return { sources: statement.grader.sources, files: { ...statement.grader.files, ...byName(splitFiles(source, names, { keepLines: true })) } };
    },
    ownFiles: handIn,
    runWords: () => ({ failed: 'not the same as the sample output', ...(statement?.grader && !library() && { crashed: 'stopped with an error' }) }),
    runNote: ({ judged, told }) => (told
      ? 'The official sample grader checked the answer, and this is what it printed. The numbers after "Accepted", such as how many calls were made, can decide the points, so compare them with the statement.'
      : statement?.grader && !library() ? `This is what the official sample grader printed. Many olympiad problems accept other answers too, so compare it with the statement. Some graders only stop with an exit code when an answer is wrong.${
        labelled(/two steps|communication/i) ? ' On oj.uz the steps can run as separate programs, so do not keep anything in global variables from one step to the next.' : ''}`
      : judged ? 'Some olympiad problems accept other answers too, so compare it with the statement.' : null),

    // ---- submitting ----
    submitLanguage: () => /C\+\+(17|20)/.exec(app.state?.settings.submitLanguage)?.[0] || 'C++20',
    submitPage: () => `${SITE}/problem/submit/${alias}`,
    mySubmissions: () => `${SITE}/problem/submissions/${alias}`,
    offerByHand: true,
    sending: 'Opening oj.uz.',
    pollMs: 2500,
    giveUpMs: 10 * 60_000,

    async send(run, source, language, onProgress) {
      if (outputOnly()) throw Object.assign(new Error('You hand in output files for this one. Do that on oj.uz. Nothing was submitted.'), { code: 'rejected' });
      let files;
      let starts = null; // the line of the editor before each file, when there are several
      try {
        files = splitFiles(source, handIn());
        if (files.length > 1) starts = Object.fromEntries(splitFiles(source, handIn(), { keepLines: true }).map((f, i) => [f.name, f.text.length - files[i].text.length]));
      } catch (e) { throw Object.assign(new Error(`${e.message} Nothing was submitted.`), { code: 'rejected' }); }
      const before = watching.get(alias);
      if (before) dropSubmission(before);
      watching.delete(alias);
      run.sent = { at: Date.now(), language, starts };
      let step = null;
      const onStep = (s) => { step = s; store.set(noteKey, { ...s, ...run.sent }); };
      try {
        const { submissionId, tab } = await submitCode(alias, files, language, { onProgress, onStep });
        arrived(run, submissionId, tab);
      } catch (e) {
        if (e.maybeSubmitted) run.doubt = { tab: e.tab, run: e.run }; // the note stays until this is cleared up
        throw e;
      } finally {
        if (step && !run.doubt) clearNote(step.run);
      }
    },
    mayHaveArrived: (e) => e.maybeSubmitted === true,
    submitError: ({ code, error }) => ({
      form_changed: ['The oj.uz submit page looks different from what the app expects. Submit this one on oj.uz.', h('span', { class: 'muted' }, ` ${error}`)],
    }[code] || error),
    doubt: (error) => error.replace(/\s*The code may have been submitted\.[\s\S]*$/, ''),

    startWatch(run) { // also after "Check the verdict again"
      run.paused = false;
      if (!run.submissionId) return;
      Object.assign(run.look, { id: run.submissionId, reopened: false, reloads: 0, since: undefined });
      watching.set(alias, run.look);
    },
    async poll(run) {
      if (!run.submissionId) {
        const { id: found, gone: lost } = await lookForSubmission(run.doubt, alias);
        if (!found && !lost) return {};
        clearNote(run.doubt.run);
        if (!found) return { stop: 'The app cannot tell whether oj.uz has this submission. Look at the list there.' };
        run.uncertain = false;
        arrived(run, found, run.doubt.tab);
      }
      const { submission, stop, note } = await lookAtSubmission(run.look, run.submissionId);
      if (!submission) return { submission: run.submission, stop, note };
      submission.compileOutput = moveLines(submission.compileOutput, run.sent?.starts);
      if (submission.verdict) keep(submission);
      return { submission, stop, note };
    },
    /** What the last visit left open: a submission that was being sent, or one without a score. */
    async unfinished() {
      const note = store.get(noteKey);
      if (note?.run) {
        const left = await recoverSubmission(note);
        if (!left) return null; // another tab of the app is on it
        const run = { sent: { at: note.at, language: note.language, starts: note.starts } };
        if (left.sent) return { ...run, code: 'unknown', uncertain: true, error: 'The app was closed or lost sight of the page while the code was being sent.', doubt: { tab: left.tab, run: note.run } };
        clearNote(note.run);
        if (Date.now() - note.at < DAY) return { ...run, code: 'rejected', error: 'The app was closed or reloaded before the code was sent. Nothing was submitted.' };
      }
      const [last] = sent();
      if (last?.verdict !== 'UNREAD') return null;
      return { submissionId: last.id, look: { at: last.createdAt }, paused: true };
    },
    addSubmission: (list, s) => (list?.some((x) => x.id === s.id) ? list.map((x) => (x.id === s.id ? s : x)) : [s, ...(list || [])]),
    verdictWord: (s) => (s.verdict === 'UNREAD' ? 'Score not read yet' : s.score == null ? null : `${s.score} / ${s.max} points`),
    // The tab shows the saved list, so it knows about this score at once.
    saveVerdict: ({ submission }) => keepVerdict(id, submission),
  };

  function arrived(run, submissionId, tab) {
    run.submissionId = submissionId;
    run.look = { id: submissionId, tab, at: run.sent.at };
    watching.set(alias, run.look);
    keep({ id: submissionId, verdict: null, status: 'Waiting', createdAt: run.sent.at, language: run.sent.language, url: `${SITE}/submission/${submissionId}`, timeMs: null });
  }
  function keep(submission) {
    const list = (store.get(subsKey) || []).filter((s) => Number.isInteger(s?.id) && s.id !== submission.id);
    store.set(subsKey, [{ ...submission, compileOutput: undefined }, ...list].sort((a, b) => b.id - a.id).slice(0, KEEP));
  }
}

/** Line numbers of the compiler on oj.uz, as they are in the editor. */
function moveLines(text, starts) {
  if (!starts || !text) return text;
  return text.replace(/^(\S+?):(\d+)(?=:)/gm, (all, name, line) => (starts[name] ? `${name}:${Number(line) + starts[name]}` : all));
}

const NO_GRADER = 'oj.uz does not offer the grader of this problem, so your code cannot run here. You can still submit it.';
const NO_JUDGE = 'This problem talks to a judge program that only oj.uz has, so it cannot be tested fully here. In Custom input you can type what the judge would answer.';

const byName = (files) => Object.fromEntries(files.map((f) => [f.name, f.text]));
const link = (href, text) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);
