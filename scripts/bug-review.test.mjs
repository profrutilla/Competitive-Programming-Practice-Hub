import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseProblemKey, problemKey } from '../core/cf.js';
import { buildView } from '../core/recommend.js';
import { createDispatch } from '../core/routes.js';
import { createTracker } from '../core/tracker.js';
import { targetsFor, validateRequest } from '../helper/protocol.js';
import { findCompiler, graderSays, sameTokens } from '../js/runner.js';
import { summarizeSamples } from '../js/sample-summary.js';
import { tagFilter } from '../js/tag-filter.js';

test('runtime failures are counted separately, even without expected answers', () => {
  assert.deepEqual(summarizeSamples([], []), { passed: 0, count: 0, told: false, failures: [] });
  const results = ['passed', 'crashed', 'timeout', 'output_limit', 'ran', 'failed'].map((status, index) => ({ index, status }));
  const tests = [{ expected: '42' }, { expected: null }, {}, { expected: '42' }, {}, {}];
  assert.deepEqual(summarizeSamples(results, tests), {
    passed: 1, count: 3, told: true, failures: [['crashed', 1], ['timeout', 1], ['output_limit', 1]],
  });
  assert.deepEqual(summarizeSamples(results.slice(0, 2), tests), {
    passed: 1, count: 1, told: false, failures: [['crashed', 1]],
  });
});

test('a timed-out sample with an expected answer counts in the pass total', () => {
  const results = [{ index: 0, status: 'passed' }, { index: 1, status: 'timeout' }];
  const tests = [{ expected: '42' }, { expected: '42' }];
  assert.deepEqual(summarizeSamples(results, tests), {
    passed: 1, count: 2, told: false, failures: [['timeout', 1]],
  });
});

test('submission polling continues after SUBMITTED until the final verdict', { timeout: 3000 }, async (t) => {
  globalThis.window = { addEventListener() {} };
  t.after(() => { delete globalThis.window; });
  const { isFinal, onSubmission, submit } = await import('../js/submit.js');
  assert.equal(isFinal(null), false);
  assert.equal(isFinal({ verdict: 'TESTING' }), false);
  assert.equal(isFinal({ verdict: 'WRONG_ANSWER' }), true);
  const observed = [];
  const done = Promise.withResolvers();
  const off = onSubmission((run) => {
    if (run.submission) observed.push([run.phase, run.submission.verdict]);
    if (run.phase === 'done' || run.phase === 'gave-up') done.resolve();
  });
  t.after(off);
  const queued = ['SUBMITTED', 'OK'];
  await submit({ isTrusted: true }, {
    send: async () => {},
    poll: async () => ({ submission: { verdict: queued.shift() } }),
    pollMs: 0,
    giveUpMs: 1000,
  }, { id: '1234A' }, 'int main() {}', 'C++23');
  await done.promise;
  assert.deepEqual(observed, [['watching', 'SUBMITTED'], ['watching', 'OK'], ['done', 'OK']]);
});

test('an ambiguous grader diagnostic is not a pass on either stream', () => {
  const grader = { files: {} };
  for (const diagnostic of ['Correct false', 'Accepted false']) {
    assert.equal(graderSays({ stdout: diagnostic, stderr: '' }, grader), null);
    assert.equal(graderSays({ stdout: '', stderr: diagnostic }, grader), null);
  }
  assert.equal(graderSays({ stdout: '', stderr: 'log\nAccepted' }, grader), 'passed');
  assert.equal(graderSays({ stdout: 'Correct', stderr: 'Wrong answer' }, grader), 'failed');
  assert.equal(graderSays({ stdout: '', stderr: '' }, grader), null);
});

test('signed decimal tokens accept omitted leading digits but integers remain exact', () => {
  for (const got of ['.5', '+.5', '+0.500', '5e-1']) assert.ok(sameTokens(got, '0.500000'));
  assert.ok(sameTokens('-.5', '-0.500'));
  assert.ok(sameTokens('+0.5 yes', '.5 yes'));
  assert.ok(sameTokens('', ' \n'));
  for (const [got, expected] of [['+5', '5'], ['05', '5'], ['.6', '0.5'], ['.5tail', '.5'], ['YES', 'yes']]) {
    assert.equal(sameTokens(got, expected), false);
  }
});

test('contradictory grader lines invalidate a pass regardless of stream or trailing explanation', () => {
  const grader = { files: {} };
  const verdict = (stdout, stderr) => graderSays({ stdout, stderr }, grader);
  for (const diagnostic of ['Correct false', 'Correct false.', 'Accepted false!', 'Correct false (case 2)', 'Correct: false (0/1)']) {
    assert.equal(verdict(`Accepted\n${diagnostic}`, ''), null);
    assert.equal(verdict('', `Accepted\n${diagnostic}`), null);
    assert.equal(verdict('Accepted', diagnostic), null);
    assert.equal(verdict(diagnostic, 'Accepted'), null);
    assert.equal(verdict(diagnostic, ''), null);
    assert.equal(verdict('', diagnostic), null);
  }
  assert.equal(verdict('Correct false\nWrong answer', ''), 'failed');
  assert.equal(verdict('', 'Correct false\nWrong answer'), 'failed');
  assert.equal(verdict('Correct false', 'Wrong answer'), 'failed');
  assert.equal(verdict('Correct false (case 2)\nWrong answer', ''), 'failed');
  assert.equal(verdict('', 'Correct false (case 2)\nWrong answer'), 'failed');
  assert.equal(verdict('Accepted', ''), 'passed');
  assert.equal(verdict('', 'Correct'), 'passed');
  assert.equal(verdict('', 'log\nAccepted'), 'passed');
});

test('scientific notation and decimals match in either position', () => {
  assert.ok(sameTokens('5e-1', '0.5'));
  assert.ok(sameTokens('0.5', '5e-1'));
  assert.ok(sameTokens('0.5000001', '5.0E-1'));
  assert.equal(sameTokens('0.6', '5e-1'), false);
  assert.equal(sameTokens('05', '5'), false);
  assert.equal(sameTokens('word', '5e-1'), false);
});

test('numeric Codeforces indexes have unique routable IDs and retain leading zeroes', async () => {
  const catalogue = Array.from({ length: 14 }, (_, i) => ({
    contestId: 921, index: String(i + 1).padStart(2, '0'), name: `Labyrinth-${i + 1}`, tags: [],
  }));
  catalogue.push({ contestId: 9210, index: '1', name: 'Different contest', tags: [] });
  const view = buildView({ catalogue, submissions: [], ratedContests: [] });
  const tracker = { getView: () => view, submissionsOf: () => [] };
  const dispatch = createDispatch({ tracker, store: { read: async () => null } });
  for (const problem of catalogue) {
    const id = problemKey(problem);
    assert.equal(parseProblemKey(id), id);
    const { problem: found } = await dispatch({ method: 'GET', pathname: `/api/problem/${id}` });
    const answer = validateRequest({ ...found, reqId: 1, type: 'statement' });
    assert.ok(answer.ok);
    assert.equal(found.contestId, problem.contestId);
    assert.equal(answer.job.index, problem.index);
    assert.match(targetsFor(answer.job)[0], new RegExp(`/${problem.contestId}/${problem.index}$`));
  }
  assert.equal(parseProblemKey('1234a'), '1234A');
  assert.equal(parseProblemKey('92114'), null);
  assert.equal(validateRequest({ reqId: 1, type: 'statement', contestId: 921, index: '01/02' }).ok, false);
});

test('a rating arriving after the catalogue advances the version and refreshes the automatic range', async (t) => {
  const profileRequested = Promise.withResolvers();
  const releaseProfile = Promise.withResolvers();
  const ok = (result) => Response.json({ status: 'OK', result });
  const results = {
    'user.status': [],
    'problemset.problems': { problems: [{ contestId: 1, index: 'A', name: 'Problem', rating: 1900, tags: ['math'] }] },
    'user.rating': [],
  };
  const store = { read: async (key) => key === 'settings' ? { handle: 'tester' } : null, write: async () => {}, flush: async () => {} };
  const tracker = await createTracker({ store, minGapMs: 0, fetch: async (url) => {
    const method = new URL(url).pathname.split('/').pop();
    if (method !== 'user.info') return ok(results[method]);
    profileRequested.resolve();
    await releaseProfile.promise;
    return ok([{ rating: 1950, maxRating: 1950 }]);
  } });
  t.after(() => tracker.close());
  t.after(() => releaseProfile.resolve());
  const sync = tracker.sync();
  await profileRequested.promise;
  const dispatch = createDispatch({ store, tracker });
  const suggest = () => dispatch({ method: 'GET', pathname: '/api/suggest' });
  assert.deepEqual((await suggest()).target, { min: 800, max: 1000 });
  const version = tracker.state().version;
  releaseProfile.resolve();
  await sync;
  assert.ok(tracker.state().version > version);
  assert.deepEqual((await suggest()).target, { min: 1900, max: 2300 });
});

test('tag options refresh after an empty catalogue and retain the selected tag', async (t) => {
  globalThis.document = { createElement() {
    return {
      children: [], setAttribute() {},
      append(...nodes) { this.children.push(...nodes); },
      replaceChildren() { this.children = []; this.value = ''; },
    };
  } };
  t.after(() => { delete globalThis.document; });
  let tags = [];
  const filter = tagFilter('', async () => {
    if (!tags) throw new Error('Catalogue unavailable');
    return { tags };
  });
  const picker = filter.el.children[1];
  const options = () => picker.children.map((option) => option.value);
  await filter.refresh();
  assert.deepEqual(options(), ['']);
  tags = ['math'];
  await filter.refresh();
  assert.deepEqual(options(), ['', 'math']);
  picker.value = 'math';
  tags = ['graphs', 'math'];
  await filter.refresh();
  assert.deepEqual(options(), ['', 'graphs', 'math']);
  assert.equal(picker.value, 'math');
  tags = null;
  await filter.refresh();
  assert.equal(picker.value, 'math');
});

function compilerResponse(path, {
  chunks = path.endsWith('.wasm') ? [[0x00, 0x61], [0x73, 0x6d]] : [[1]],
  status = 200, cancel,
} = {}) {
  return new Response(new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(Uint8Array.from(chunk));
      if (!cancel) controller.close();
    },
    cancel,
  }), { status });
}

test('compiler discovery checks all release files and treats unavailable resources as missing', async () => {
  const requested = [];
  const files = [
    '/js/compile-worker.js', '/js/run-worker.js',
    ...['bundle.js', 'llvm-resources.tar', 'llvm.core.wasm', 'llvm.core2.wasm', 'llvm.core3.wasm', 'llvm.core4.wasm',
      'cpp17.pch', 'cpp20.pch', 'cpp23.pch', 'support.o'].map((file) => `/js/clang/${file}`),
  ];
  let cancelled = 0;
  const fetch = async ({ pathname }) => {
    requested.push(pathname.slice(pathname.lastIndexOf('/js/')));
    return compilerResponse(pathname, { cancel() { cancelled++; } });
  };
  assert.equal((await findCompiler(fetch)).name, 'Clang');
  assert.deepEqual(requested.sort(), files.sort());
  assert.equal(cancelled, files.length);
  assert.equal(await findCompiler(async ({ pathname }) =>
    compilerResponse(pathname, { status: pathname.endsWith('/cpp20.pch') ? 404 : 200 })), null);
  assert.equal(await findCompiler(async () => { throw new TypeError('File missing'); }), null);
});

test('compiler discovery rejects empty files and invalid or truncated WebAssembly headers', async () => {
  for (const [file, chunks] of [
    ['bundle.js', []],
    ['llvm.core.wasm', []],
    ['llvm.core.wasm', [[0x00, 0x61], [0x73, 0x00]]],
    ['llvm.core.wasm', [[0x00, 0x61, 0x73]]],
  ]) {
    const fetch = async ({ pathname }) => compilerResponse(pathname, pathname.endsWith(`/${file}`) ? { chunks } : {});
    assert.equal(await findCompiler(fetch), null);
  }
  const found = await findCompiler(async ({ pathname }) => compilerResponse(pathname));
  assert.equal(found.name, 'Clang');
  assert.equal(found.version, '22');
});
