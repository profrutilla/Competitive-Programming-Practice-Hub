// Runs Clang. Kept alive between compiles, because loading it takes a moment.
import { createCompiler } from './compiler.js';
import { runClang } from './clang/bundle.js';

const loaded = new Map();
async function load(name) {
  if (!loaded.has(name)) {
    const res = await fetch(new URL(`./clang/${name}`, import.meta.url));
    if (!res.ok) throw new Error(`the file ${name} is missing`);
    loaded.set(name, new Uint8Array(await res.arrayBuffer()));
  }
  return loaded.get(name);
}

const compile = createCompiler({ runClang, load });

self.onmessage = async ({ data: { id, source, std, memoryLimitMb, grader } }) => {
  try {
    // With a grader the source is already cut into the files it belongs to.
    const { files: code, sources } = grader ?? { files: { 'main.cpp': source }, sources: ['main.cpp'] };
    const { wasm, output } = await compile({ code, sources, std, memoryLimitMb });
    if (!wasm) self.postMessage({ id, ok: false, output, broken: false });
    else self.postMessage({ id, ok: true, module: await WebAssembly.compile(wasm), output });
  } catch (err) {
    self.postMessage({ id, ok: false, output: `The compiler stopped: ${err?.message ?? err}`, broken: true });
  }
};
