// One submission at a time, on any judge. Kept outside the problem screen so that leaving it loses nothing.
const byId = new Map();
const listeners = new Set();
let sending = false;

export const isSending = () => sending;
export const submissionFor = (id) => byId.get(id) || null;
export function onSubmission(fn) { listeners.add(fn); return () => listeners.delete(fn); }

export const isFinal = (s) => !!s && s.verdict != null && s.verdict !== 'TESTING';

// `event` must be the person's own click or key press.
export async function submit(event, judge, problem, source, language) {
  if (sending || !event?.isTrusted) return;
  sending = true;
  const run = { id: problem.id, judge, problem, phase: 'sending', message: judge.sending, startedAt: Date.now(), known: new Set(), submission: null, code: null, error: '' };
  byId.set(problem.id, run);
  emit(run);
  try {
    await judge.send(run, source, language, (message) => { run.message = message; emit(run); });
  } catch (e) {
    run.code = e.code || 'unknown';
    run.error = e.message;
    run.uncertain = judge.mayHaveArrived(e);
  } finally {
    sending = false;
  }
  if (run.code && !run.uncertain) { run.phase = 'failed'; return emit(run); }
  watch(run);
}

/** Shows what the last visit left open, if the judge knows. Resolves to the run, or null. */
export async function pickUp(judge, problem) {
  if (!judge.unfinished || byId.has(problem.id)) return null;
  const left = await judge.unfinished().catch(() => null);
  if (!left || byId.has(problem.id)) return null;
  const run = { id: problem.id, judge, problem, startedAt: Date.now(), known: new Set(), submission: null, code: null, error: '', ...left };
  byId.set(problem.id, run);
  if (run.paused) run.phase = 'gave-up';
  else if (run.uncertain) watch(run);
  else run.phase = 'failed';
  emit(run);
  return run;
}

export async function watch(run) {
  const { judge } = run;
  run.phase = 'watching';
  run.watchError = null;
  emit(run);
  try { await judge.startWatch?.(run); } catch (e) { run.watchError = e.message; }
  const until = Date.now() + judge.giveUpMs;
  while (Date.now() < until && byId.get(run.id) === run) {
    try {
      const { submission, submissions, stop, note } = await judge.poll(run);
      run.watchError = stop || note || null;
      if (submission) run.submission = submission;
      emit(run, submissions);
      if (stop) break;
      if (isFinal(submission)) {
        if (judge.saveVerdict) await judge.saveVerdict(run).catch(() => {}); // the verdict matters more
        run.phase = 'done';
        return emit(run, submissions);
      }
    } catch (e) { run.watchError = e.message; emit(run); }
    await new Promise((r) => setTimeout(r, judge.pollMs));
  }
  if (byId.get(run.id) === run) { run.phase = 'gave-up'; emit(run); }
}

function emit(run, submissions) { for (const fn of [...listeners]) fn(run, submissions); }

window.addEventListener('beforeunload', (e) => { if (sending) e.preventDefault(); });
