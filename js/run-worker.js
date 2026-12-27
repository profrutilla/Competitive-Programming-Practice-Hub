// Runs one compiled program once, then is thrown away by runner.js.
import { runProgram } from './wasi.js';

self.onmessage = async ({ data: { module, input } }) => {
  let last = performance.now();
  const result = await runProgram(module, input, {
    onStart: () => self.postMessage({ type: 'started' }),
    // Lets the page show what was printed before a timeout.
    onOutput: (read) => {
      if (performance.now() - last < 100) return;
      last = performance.now();
      self.postMessage({ type: 'partial', stdout: read() });
    },
  });
  self.postMessage({ type: 'done', result });
};
