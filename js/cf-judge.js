// What the problem screen needs to know about Codeforces. cses/judge.js has the same shape for CSES.
//
// load(id) -> {problem, statement, code, submissions}; submissions null = not known yet, then `submissionsOf` is asked
// (such a judge also needs `addSubmission(list, submission)`, because its polls do not bring the whole list).
// tags(problem) -> nodes that hint at the solution, hidden until the person asks; `tagsName` is the word on the button. Optional.
// signedOut() -> bool: optional; while true, the submissions are read again whenever the window gets focus.
// helper = {waiting, check() -> bool, steps(), without}: something that must answer before the judge can be reached. Optional.
// fetchStatement(problem, onProgress) -> {statement, submissions?}
// stds: the C++ versions the judge has, when not all. Optional.
// showPdf(base64) -> {el, ready, destroy}: draws statement.pdf. extras(statement) -> nodes below the samples. Optional.
// samplesFromPdf(statement, what showPdf gave) -> the statement with the examples of its PDF, or null. samplesNote(statement) -> a line about them. Optional.
// starter(statement) -> the code to start with, or null; waitsForStarter: it comes with the statement; startNote() -> a line about it. Optional.
// prepareRun(source) -> {files, sources} to compile with a grader, or null; ownFiles() names the person's part. runWords(), runNote({judged, told}): wording;
// `judged`: something was compared; `told`: the grader itself said if the answer is right. Optional.
// send(run, source, language, onProgress), then poll(run) -> {submission, submissions?, stop?, note?} until the verdict is final.
// unfinished() -> what the last visit left open, as fields of a run: {code, error, uncertain?} or {submissionId, paused: true}, or null. Optional.
import { contestArea } from '../core/cf.js';
import { api, get } from './api.js';
import { app, refreshState } from './state.js';
import { checkExtension, onExtension, requestStatement, requestSubmit } from './ext.js';
import { h, ratingEl } from './dom.js';
import { installSteps } from './setup.js';

const submissionsOf = async (problem) => (await get(`/api/problem/${problem.id}`)).submissions;
const contestPage = (problem) => `https://codeforces.com/${contestArea(problem.contestId)}/${problem.contestId}`;

export const codeforcesJudge = {
  name: 'Codeforces',
  back: '#/upsolve',
  defaultLimits: { timeLimitMs: 2000, memoryLimitMb: 256 },

  load: (id) => get(`/api/problem/${id}`),
  loadError: (e) => (e.status === 404 ? 'This problem is not in the Codeforces problem list. Check the number, or sync and try again.' : e.message),

  heading: (problem) => `${problem.id}. ${problem.name}`,
  pageTitle: (problem) => `${problem.id} ${problem.name}`,
  facts: (problem) => ratingEl(problem.rating),
  tags: (problem) => [
    h('p', null, problem.tags.length ? problem.tags.join(', ') : 'No tags.')],
  noSubmissions: () => 'None yet.',

  helper: {
    waiting: 'Looking for the browser extension.',
    check: checkExtension,
    steps: installSteps,
    without: 'You can still write and run code. Read the statement on Codeforces and add its samples below.',
  },
  onReachable: onExtension,
  fetchStatement: async (problem, onProgress) => ({ statement: cleanStatement(await requestStatement(problem, onProgress)) }),
  statementError: (e) => ({
    login_required: 'Codeforces asks you to sign in before it shows this problem. Sign in on the Codeforces tab, then try again.',
    challenge: 'Codeforces wants to check that you are human. Finish the check on the Codeforces tab, then try again.',
    timeout: 'Codeforces did not answer in time.',
    not_found: 'Codeforces does not show this problem. It may be private or removed.',
    form_changed: 'The Codeforces page looks different from what the extension expects.',
  }[e.code] || `The statement could not be loaded. ${e.message}`),

  // A new state version means that Codeforces data changed.
  submissionsAfterSync: submissionsOf,

  submitLanguage: () => app.state?.settings.submitLanguage || 'C++23',
  submitPage: (problem) => contestArea(problem.contestId) === 'gym'
    ? `${contestPage(problem)}/submit` : `${contestPage(problem)}/submit/${problem.index}`,
  mySubmissions: (problem) => `${contestPage(problem)}/my`,
  sending: 'Opening Codeforces.',
  pollMs: 3000,
  giveUpMs: 190000,

  async send(run, source, language, onProgress) {
    try { run.known = new Set((await submissionsOf(run.problem)).map((s) => s.id)); } catch { /* the time check still applies */ }
    await requestSubmit(run.problem, source, language, onProgress);
  },
  // These can happen after Submit was pressed on Codeforces. Unless the extension says otherwise, look for the submission.
  mayHaveArrived: (e) => ['timeout', 'unknown', 'login_required'].includes(e.code || 'unknown') && !/nothing was submitted/i.test(e.message),
  submitError: ({ code, error }) => ({
    login_required: 'You are not signed in to Codeforces. Sign in on the Codeforces tab, then press Submit again.',
    challenge: 'The Codeforces human check was not finished. Finish it on the Codeforces tab, then press Submit again.',
    not_found: 'Codeforces does not offer this problem for submission.',
    form_changed: 'The Codeforces submit page looks different from what the extension expects. Submit this one on Codeforces.',
    rejected: `Codeforces did not accept the code. ${error}`,
  }[code] || error),

  startWatch: (run) => api('POST', `/api/watch/${run.id}`),
  async poll(run) {
    const submissions = await submissionsOf(run.problem);
    const submission = submissions
      .filter((s) => !run.known.has(s.id) && s.createdAt > run.startedAt - 300000)
      .sort((a, b) => b.createdAt - a.createdAt || b.id - a.id)[0];
    return { submission, submissions };
  },
  afterVerdict: () => refreshState(),
};

// The extension's answer, reduced to the fields and types the app expects.
function cleanStatement(s) {
  if (!s || typeof s.html !== 'string') throw new Error('The extension returned a statement that could not be read.');
  const num = (v, d) => (Number.isFinite(v) && v > 0 ? v : d);
  return {
    title: String(s.title ?? ''), timeLimit: String(s.timeLimit ?? ''), timeLimitMs: num(s.timeLimitMs, 2000),
    memoryLimit: String(s.memoryLimit ?? ''), memoryLimitMb: num(s.memoryLimitMb, 256), html: s.html,
    samples: (Array.isArray(s.samples) ? s.samples : []).map((x) => ({ input: String(x?.input ?? ''), output: String(x?.output ?? '') })),
    fetchedAt: num(s.fetchedAt, Date.now()),
  };
}
