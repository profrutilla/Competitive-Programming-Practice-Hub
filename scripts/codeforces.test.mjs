import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { buildView, searchProblems, suggest } from '../core/recommend.js';
import { CF_ORIGIN, isSubmissionsPage, targetsFor } from '../helper/protocol.js';

test('Gym requests target the Gym statement and submit pages', () => {
  const problem = { contestId: 100_000, index: 'A' };
  assert.deepEqual(targetsFor({ ...problem, type: 'statement' }), [`${CF_ORIGIN}/gym/100000/problem/A`]);
  assert.deepEqual(targetsFor({ ...problem, type: 'submit' }), [`${CF_ORIGIN}/gym/100000/submit`]);
  assert.ok(isSubmissionsPage(`${CF_ORIGIN}/gym/100000/my?locale=en`, problem.contestId));
  assert.ok(!isSubmissionsPage(`${CF_ORIGIN}/gym/100001/my`, problem.contestId));
  assert.ok(!isSubmissionsPage(`${CF_ORIGIN}/problemset/status`, problem.contestId));
});

test('regular Codeforces URLs and fallbacks still work', () => {
  const problem = { contestId: 1234, index: 'A' };
  assert.deepEqual(targetsFor({ ...problem, type: 'statement' }), [
    `${CF_ORIGIN}/problemset/problem/1234/A`, `${CF_ORIGIN}/contest/1234/problem/A`,
  ]);
  assert.deepEqual(targetsFor({ ...problem, type: 'submit' }), [
    `${CF_ORIGIN}/contest/1234/submit`, `${CF_ORIGIN}/problemset/submit`,
  ]);
  assert.ok(isSubmissionsPage(`${CF_ORIGIN}/contest/1234/my`, problem.contestId));
  assert.ok(isSubmissionsPage(`${CF_ORIGIN}/problemset/status/`, problem.contestId));
  assert.ok(!isSubmissionsPage('not a URL', problem.contestId));
});

test('an index-based form recognizes the matching Gym or contest submit page', () => {
  const context = {};
  const script = readFileSync(new URL('../helper/cf-form.js', import.meta.url), 'utf8');
  runInNewContext(script, context);
  const program = { value: '42', textContent: 'GNU G++23' };
  const fields = {
    '[name="submittedProblemIndex"]': { tagName: 'SELECT', options: [{ value: 'A' }], value: 'A' },
    'select[name="programTypeId"]': { options: [program], value: program.value },
    'textarea[name="source"]': { value: 'int main() {}' },
    '#singlePageSubmitButton': {},
  };
  const form = { querySelector: (selector) => fields[selector] ?? null };
  const job = { contestId: 100_000, index: 'A', source: 'int main() {}', language: 'C++23' };
  const verify = context.CFP.verifyForm;
  assert.equal(verify(form, job, '/gym/100000/submit'), null);
  assert.equal(verify(form, { ...job, contestId: 1234 }, '/contest/1234/submit'), null);
  assert.match(verify(form, job, '/gym/100001/submit'), /not on the Codeforces submit form/);
});

test('a solved problem does not hide a different problem with the same title', () => {
  const solved = { contestId: 1234, index: 'A', name: 'Same title', rating: 900, tags: [] };
  const unrelated = { ...solved, contestId: 1235 };
  const view = buildView({
    catalogue: [solved, unrelated],
    submissions: [{ ...solved, verdict: 'OK' }, { ...unrelated, verdict: 'WRONG_ANSWER' }],
    ratedContests: [1234, 1235],
  });
  assert.equal(view.byId.get('1234A').solved, true);
  assert.equal(view.byId.get('1235A').solved, false);
  assert.equal(view.byId.get('1235A').attempted, true);
  assert.equal(view.stats.solved, 1);
  assert.deepEqual(view.upsolve.map((p) => p.id), ['1235A']);
  assert.deepEqual(searchProblems(view, { status: 'unsolved' }).problems.map((p) => p.id), ['1235A']);
  assert.deepEqual(suggest(view, { seed: 'test' }).problems.map((p) => p.id), ['1235A']);
});

test('empty input yields no solved problems and a pending verdict is not accepted', () => {
  const empty = buildView({ catalogue: [], submissions: [], ratedContests: [] });
  assert.deepEqual(empty.stats, { solved: 0, attemptedUnsolved: 0, upsolve: 0 });
  const problem = { contestId: 1234, index: 'A', name: 'Pending', tags: [], verdict: 'TESTING' };
  const view = buildView({ catalogue: [], submissions: [problem], ratedContests: [] });
  assert.equal(view.byId.get('1234A').solved, false);
  assert.equal(view.byId.get('1234A').attempted, false);
});
