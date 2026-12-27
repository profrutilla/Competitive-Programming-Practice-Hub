export function summarizeSamples(results, tests) {
  let passed = 0;
  let count = 0;
  let told = false;
  const failures = new Map();
  for (const [i, { index, status }] of results.entries()) {
    if (['crashed', 'timeout', 'output_limit'].includes(status)) {
      failures.set(status, (failures.get(status) ?? 0) + 1);
      continue;
    }
    const expected = (tests[index] || tests[i]).expected != null;
    const verdict = status === 'passed' || status === 'failed';
    if (verdict && !expected) told = true;
    if (expected || verdict) count++;
    if (status === 'passed') passed++;
  }
  return { passed, count, told, failures: [...failures] };
}
