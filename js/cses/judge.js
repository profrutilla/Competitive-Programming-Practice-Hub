// What the problem screen needs to know about CSES. The shape is described in ../cf-judge.js.
import { api, get } from '../api.js';
import { app } from '../state.js';
import { h } from '../dom.js';
import { loadResult, loadTask, submitTask } from './client.js';

const SITE = 'https://cses.fi';
const INTERACTIVE = "This task talks to CSES's judge while it runs, so it can't be run on samples here. Custom input still works.";

export function csesJudge(taskId) {
  const id = `CSES-${taskId}`;
  const taskPage = `${SITE}/problemset/task/${taskId}`;
  let signedIn = null; // null = not known yet
  async function read() {
    const task = await loadTask(taskId);
    signedIn = task.account != null || task.submissions.length > 0;
    return task;
  }
  const submissionsOf = async () => (await read()).submissions;

  return {
    name: 'CSES',
    back: '#/cses',
    defaultLimits: { timeLimitMs: 1000, memoryLimitMb: 512 },

    async load() {
      const [{ statement }, { code }, cached] = await Promise.all([
        get(`/api/statement/${id}`), get(`/api/code/${id}`), get('/api/cses').catch(() => null)]);
      const task = cached?.list?.tasks.find((t) => t.id === id);
      return { problem: { name: `Task ${taskId}`, ...task, id, url: taskPage }, statement, code, submissions: null };
    },
    loadError: (e) => e.message,

    heading: (problem, statement) => statement?.title || problem.name,
    pageTitle: (problem, statement) => statement?.title || problem.name,
    facts: (problem) => [
      Number.isFinite(problem.solvedBy) && h('span', { class: 'muted' }, `Solved by ${problem.solvedBy.toLocaleString('en-US')}`)],
    tagsName: 'topic', // "Dynamic Programming" gives away a lot
    tags: (problem) => problem.section && h('p', null, problem.section),
    noSubmissions: () => (signedIn ? 'None yet.' : ['Not signed in to CSES. ', link(`${SITE}/login`, 'Sign in on CSES'), ' to submit and to see your submissions.']),
    signedOut: () => signedIn === false,
    noSamples: (problem, statement) => (isInteractive(problem, statement) ? INTERACTIVE : null),
    // CSES uses h1 inside the statement. Here the problem's name is the h1.
    arrange(body) {
      for (const old of body.querySelectorAll('h1')) old.replaceWith(h('h2', { class: 'section-title' }, [...old.childNodes]));
    },

    fetchStatement: read,
    submissionsOf,
    statementError: (e) => ({
      login_required: 'CSES asks you to sign in before it shows this task. Sign in on CSES, then try again.',
      not_found: 'CSES does not have this task.',
      timeout: 'CSES did not answer in time.',
      form_changed: 'The CSES page looks different from what the app expects.',
    }[e.code] || `The statement could not be loaded. ${e.message}`),

    submitLanguage: () => /C\+\+\d\d/.exec(app.state?.settings.submitLanguage)?.[0] || 'C++23',
    submitPage: () => `${SITE}/problemset/submit/${taskId}/`,
    mySubmissions: () => taskPage,
    offerByHand: true,
    sending: 'Sending your code to CSES.',
    pollMs: 2500,
    giveUpMs: 180000,

    async send(run, source, language) {
      // Null when unknown: an old submission must never be taken for the new one.
      run.known = await submissionsOf().then((list) => (signedIn ? new Set(list.map((s) => s.id)) : null), () => null);
      run.submissionId = (await submitTask(taskId, source, language))?.submissionId ?? null;
    },
    mayHaveArrived: (e) => e.maybeSubmitted === true || (['timeout', 'unknown'].includes(e.code || 'unknown') && !/nothing was submitted/i.test(e.message)),
    submitError: ({ code, error }) => ({
      login_required: ['You are not signed in to CSES. ', link(`${SITE}/login`, 'Sign in on CSES'), ', then press Submit again.'],
      not_found: 'CSES does not offer this task for submission.',
      form_changed: ['The CSES submit page looks different from what the app expects. Submit this one on CSES.', h('span', { class: 'muted' }, ` ${error}`)],
    }[code] || error),
    // The screen gives the warning itself.
    doubt: (error) => error.replace(/\s*The code may have been submitted\.[\s\S]*$/, ''),

    async poll(run) {
      let submissions;
      if (!run.submissionId) {
        submissions = await submissionsOf();
        if (!run.known) return { submissions, stop: 'Your earlier submissions could not be read before sending, so the app cannot tell which one is new. Look at the list on CSES.' };
        const fresh = submissions.map((s) => s.id).filter((n) => !run.known.has(n));
        if (!fresh.length) return { submissions };
        if (fresh.length !== 1) return { submissions, stop: 'More than one new submission appeared. Check your submissions on CSES to see which one is yours.' };
        [run.submissionId] = fresh;
      }
      return { submission: await loadResult(run.submissionId), submissions };
    },
    addSubmission: (list, s) => (list?.some((x) => x.id === s.id) ? list.map((x) => (x.id === s.id ? s : x)) : [s, ...(list || [])]),
    // The task page only says that a submission failed, not why.
    verdictWord: (s) => (s.verdict !== 'REJECTED' ? null : s.status && s.status !== 'READY' ? `Not accepted (${s.status.toLowerCase()})` : 'Not accepted'),
    // The CSES tab shows the saved list, so it knows about this verdict at once.
    async saveVerdict({ submission }) {
      const { list } = await get('/api/cses');
      const task = list?.tasks.find((t) => t.id === id);
      const status = submission.verdict === 'OK' ? 'solved' : 'attempted';
      if (!task || task.status === status || task.status === 'solved') return;
      task.status = status;
      await api('PUT', '/api/cses', { list });
    },
  };
}

const link = (href, text) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);

function isInteractive(problem, statement) {
  return /interactive/i.test(problem.section || '') || /<h\d[^>]*>\s*Interaction\s*<\/h\d>/i.test(statement?.html || '');
}
