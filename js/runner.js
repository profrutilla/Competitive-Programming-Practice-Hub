// Compiles C++ with Clang (WebAssembly) in one worker and runs each test in its own short-lived worker.
// Same results as server/runner.js. Programs run in the WebAssembly sandbox with only stdin, stdout and a clock.
const COMPILE_TIMEOUT_MS = 120_000;
const START_TIMEOUT_MS = 20_000;
const TIME_FACTOR = 2; // WebAssembly is somewhat slower than a native build, so allow twice the limit
const CACHE_SIZE = 4;

export const CLANG_VERSION = '22';
export const resetCompilerCache = () => {};
const COMPILER_FILES = [
  './compile-worker.js', './run-worker.js', './clang/bundle.js', './clang/llvm-resources.tar',
  './clang/llvm.core.wasm', './clang/llvm.core2.wasm', './clang/llvm.core3.wasm', './clang/llvm.core4.wasm',
  './clang/cpp17.pch', './clang/cpp20.pch', './clang/cpp23.pch', './clang/support.o',
];
export async function findCompiler(fetch = globalThis.fetch) {
  const available = await Promise.all(COMPILER_FILES.map(async (file) => {
    try {
      const response = await fetch(new URL(file, import.meta.url));
      // Existence is enough; don't read the compiler binaries into memory here.
      await response.body?.cancel();
      return response.ok;
    } catch { return false; }
  }));
  return available.every(Boolean) ? {
    name: 'Clang', version: CLANG_VERSION, bits: null, path: '',
    note: 'Runs inside your browser. Codeforces compiles your submission with GCC.',
  } : null;
}

// A number with decimals may have more or fewer digits than the sample: 0.8333333333 for 0.833333333.
const DECIMAL = /^[+-]?(?:\d+\.\d*|\.\d+)$/;
const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
const near = (got, wanted) => DECIMAL.test(wanted) && NUMBER.test(got) && Number.isFinite(Number(wanted))
  && Math.abs(got - wanted) <= 1e-6 * Math.max(1, Math.abs(wanted));

/** Is what the program printed (`a`) the same as the sample output (`b`)? */
export const sameTokens = (a, b) => {
  const tokens = (s) => s.split(/\s+/).filter(Boolean);
  const x = tokens(a); const y = tokens(b);
  return x.length === y.length && x.every((t, i) => t === y[i] || near(t, y[i]));
};

let worker = null;
let nextId = 0;

function compile(job) {
  worker ??= new Worker(new URL('./compile-worker.js', import.meta.url), { type: 'module' });
  const w = worker;
  const id = ++nextId;
  return new Promise((resolve) => {
    const done = (answer, broken) => {
      clearTimeout(timer);
      w.removeEventListener('message', onMessage);
      w.removeEventListener('error', onError);
      if (broken && worker === w) { w.terminate(); worker = null; }
      resolve(answer);
    };
    const onMessage = ({ data }) => { if (data.id === id) done(data, data.broken); };
    const onError = (e) => done({ ok: false, output: `The compiler could not start: ${e.message || 'unknown reason'}.` }, true);
    const timer = setTimeout(() => done({ ok: false, output: 'Compiling took more than 2 minutes, so it was stopped.' }, true), COMPILE_TIMEOUT_MS);
    w.addEventListener('message', onMessage);
    w.addEventListener('error', onError);
    w.postMessage({ id, ...job });
  });
}

const cache = new Map();

async function build(job) {
  const key = JSON.stringify(job);
  const hit = cache.get(key);
  if (hit) return hit;
  const built = await compile(job);
  if (built.ok) {
    cache.set(key, built);
    if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value);
  }
  return built;
}

// The graders of JOI (and some others) check the answer themselves and say so.
const WRONG = /^\s*(case #\d+: *)?(wrong answer|incorrect)\b/im;
const RIGHT = /^\s*(case #\d+: *)?(accepted|correct)\b/i;
// They say "Accepted" to every answer in the right form, and the numbers after it matter: JOI21_ancient_machine, JOI17_broken_device.
const ANY_ANSWER = /\bgood_count\b|\bmin_wa\b/;

/**
 * 'failed' or 'passed' when the official grader says so, else null. "Accepted" counts only when nothing else is printed, because
 * JOI24_spy3 and JOI22_flights also print answers that they did not check. "false" is that of JOI26_voltage, not checked either.
 */
export function graderSays({ stdout, stderr }, { files }) {
  if (WRONG.test(stdout) || WRONG.test(stderr)) return 'failed';
  const lines = (stdout.trim() ? stdout : stderr).split('\n').filter((l) => l.trim());
  const accepted = (line) => RIGHT.test(line) && !/\bfalse$/i.test(line.trim());
  const right = stdout.trim() ? lines.length > 0 && lines.every(accepted) : lines.some(accepted);
  return right && !Object.values(files).some((text) => ANY_ANSWER.test(text)) ? 'passed' : null;
}

const ANSWER = /\.out(put)?$|^out(put)?\.txt$/i;

function runTest(module, test, index, timeLimitMs, grader) {
  return new Promise((resolve) => {
    const w = new Worker(new URL('./run-worker.js', import.meta.url), { type: 'module' });
    let stdout = '';
    let startedAt = performance.now();
    const finish = (r) => {
      clearTimeout(timer);
      w.terminate();
      const result = { index, status: 'ran', stdout, stderr: '', exitCode: null, timeMs: Math.round(performance.now() - startedAt), ...r };
      // Some graders write the answer to a file ("boxes.out") and not to the screen. Without a grader such a file
      // only counts when the screen is empty: otherwise it may be there for debugging.
      const answer = (grader || !result.stdout.trim()) && result.files?.find((f) => f.text && ANSWER.test(f.name));
      result.files = (result.files ?? []).filter((f) => f !== answer && f.text);
      if (answer) {
        if (result.stdout.trim()) result.files.unshift({ name: 'Printed on the screen', text: result.stdout });
        result.stdout = answer.text;
      }
      const said = grader && graderSays(result, grader);
      // Many of them end with an exit code after "Wrong Answer".
      if (said === 'failed' && (result.status === 'ran' || result.exitCode)) result.status = 'failed';
      else if (result.status === 'ran' && test.expected == null) result.status = said ?? 'ran';
      else if (result.status === 'ran') result.status = sameTokens(result.stdout, test.expected) ? 'passed' : 'failed';
      resolve(result);
    };
    let timer = setTimeout(() => finish({ status: 'crashed', stderr: 'The program could not be started.' }), START_TIMEOUT_MS);
    w.onerror = (e) => finish({ status: 'crashed', stderr: e.message || 'The program could not be started.' });
    w.onmessage = ({ data }) => {
      if (data.type === 'started') {
        clearTimeout(timer);
        startedAt = performance.now();
        timer = setTimeout(() => finish({ status: 'timeout' }), timeLimitMs * TIME_FACTOR);
      } else if (data.type === 'partial') stdout = data.stdout;
      else finish(data.result);
    };
    w.postMessage({ module, input: test.input });
  });
}

let queue = Promise.resolve();

/** `grader` = {files: {name: text}, sources: [names to compile]}: the person's files and the official grader, instead of `source`. */
export function runCode({ source, std, tests, timeLimitMs, memoryLimitMb, grader }) {
  const result = queue.then(async () => {
    const built = await build(grader ? { std, memoryLimitMb, grader } : { source, std, memoryLimitMb });
    if (!built.ok) return { ok: false, stage: 'compile', compileOutput: built.output, results: [] };
    const results = [];
    for (const [index, test] of tests.entries()) results.push(await runTest(built.module, test, index, timeLimitMs, grader));
    const ok = results.every((r) => r.status === 'passed' || r.status === 'ran');
    return { ok, stage: 'run', compileOutput: built.output, results };
  });
  queue = result.catch(() => {});
  return result;
}
