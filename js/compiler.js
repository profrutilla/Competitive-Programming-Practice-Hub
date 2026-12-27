// Turns the files of one program into a WebAssembly module. Each file is compiled on its own and then linked, so a grader,
// which never changes, is compiled only once. `runClang` and `load` (gives a file of the build) come from the caller.
import { INC, STEPS, linkArgs, needsSteps, objectArgs, pchName } from './clang-args.js';

const TOO_SMALL = /(maximum|initial) memory too small/;
const NOTES = [
  [/'ext\/[^']*' file not found/, 'The compiler in the browser does not have GCC\'s ext/ headers (such as pb_ds ordered_set). You can still submit this code: the judges use GCC, which has them.'],
  [/undefined symbol: /, (sources) => `A function that is used is not defined.${sources.length > 1 ? ' Check that the name and the parameters of your function are still the same as in the starting code.' : ''}`],
  [/duplicate symbol: (main|__main_void|__original_main)\b/, 'Leave out main(): the official grader already has one, and it calls your function.'],
  [/ in asm$|'\w+intrin\.h' file not found/m, 'This code uses instructions of PC processors, which a program in the browser does not have. The judges do have them.'],
  [TOO_SMALL, 'The global arrays need more memory than a program in the browser can have (4 GB).'],
];
// Every file gets the precompiled <bits/stdc++.h>, which is what makes compiling quick. But a file that does not ask for that
// header may use a name from it for itself: the grader of IOI23_lockpicking has a variable `j0`, which is a function in <math.h>.
// Such names get another spelling in that file. If that is not enough, the file is compiled with only the headers it names.
const CLASH = /error: (?:redefinition of|redeclaration of|conflicting types for|reference to|declaration of) '(\w+)'(?=[^\n]*(?:\n(?!\S+:\d+:\d+: (?:error|fatal))[^\n]*)*?\n\/usr\/include\/)/g;
const OWN_CHOICE = /^\s*#\s*include\s*<(bits\/stdc\+\+\.h|cmath|math\.h)>/m; // GCC refuses the clash as well
const respell = (names, text) => `${names.map((n) => `#define ${n} own_${n}\n`).join('')}#line 1\n${text}`;
const KEEP = 12;

/** The linker names our object files and Clang adds a line on how to see its commands; neither says anything to the person. */
const tidy = (text) => text.replace(/^wasm-ld: error: duplicate symbol: __(main_void|original_main)\n(>>>.*\n?)*/gm, '')
  .replace(/^wasm-ld: error: (\S+)\.o: /gm, '$1: error: ').replace(/^(>>> defined in \S+)\.o$/gm, '$1')
  .replace(/^clang(\+\+)?: error: linker command failed.*\n?/gm, '').trim();

/** The lines of our own files that Clang refused. */
const failedLines = (errors, code) => [...errors.matchAll(/^([^\s:]+):(\d+):\d+: (?:fatal )?error:/gm)]
  .map(([, name, n]) => code[name]?.split('\n')[n - 1]?.trim()).filter((l) => l?.length > 5);

/**
 * "Two steps" and communication problems have two files of the person, such as Anna.cpp and Bruno.cpp. On oj.uz each is a program of
 * its own, but the sample grader needs both in one. So what both define for themselves (`int n;`, `struct node`) is made local
 * to its file: the linker would refuse the first, and silently take the second from one file for both.
 * `objects` are WebAssembly object files; see "linking" in github.com/WebAssembly/tool-conventions/blob/main/Linking.md.
 */
export function separate(objects) {
  const read = objects.map((bytes) => {
    const symbols = []; const groups = []; // {name, at: where its flags are}, where their names are
    const imports = []; // functions of other files; their symbols have no name of their own
    let at = 8;
    const number = () => { let n = 0; for (let shift = 0; ; shift += 7) { const b = bytes[at++]; n += (b & 127) * 2 ** shift; if (b < 128) return n; } };
    const text = () => { const n = number(); at += n; return new TextDecoder().decode(bytes.subarray(at - n, at)); };
    while (at < bytes.length) {
      const id = bytes[at++]; const size = number(); const end = at + size;
      if (id === 2) for (let n = number(); n > 0; n--) {
        text(); // "env"
        imports.push(text());
        const kind = bytes[at++];
        if (kind === 1 || kind === 3) at++; // the type of a table or a global
        if (kind === 1 || kind === 2) { const limits = number(); number(); if (limits & 1) number(); } else if (kind === 3) at++; else { if (kind === 4) at++; number(); }
      } else if (id === 0 && text() === 'linking') {
        number(); // version
        while (at < end) {
          const type = bytes[at++]; const length = number(); const stop = at + length;
          if (type === 7) for (let n = number(); n > 0; n--) { const long = number(); groups.push(at); at += long; number(); for (let k = number(); k > 0; k--) { number(); number(); } }
          if (type === 8) for (let n = number(); n > 0; n--) {
            const kind = bytes[at++]; const symbol = { at }; const flags = number();
            symbol.missing = Boolean(flags & 0x10); symbol.local = (flags & 3) === 2;
            if (kind === 3) { number(); continue; }
            if (kind !== 1) number();
            if (kind === 1 || !symbol.missing || flags & 0x40) symbol.name = text();
            if (kind === 1 && !symbol.missing) { number(); number(); number(); }
            symbols.push(symbol);
          }
          at = stop;
        }
      }
      at = end;
    }
    return { symbols: symbols.filter((s) => !s.local), groups, imports };
  });
  const missing = new Set(read.flatMap((o) => [...o.imports, ...o.symbols.filter((s) => s.missing).map((s) => s.name)]));
  const parts = read.filter((o) => !o.symbols.some((s) => !s.missing && /^(main|__original_main|__main_void|__main_argc_argv)$/.test(s.name)));
  const times = new Map();
  for (const o of parts) for (const s of o.symbols) if (!s.missing) times.set(s.name, (times.get(s.name) ?? 0) + 1);
  return objects.map((bytes, i) => {
    if (!parts.includes(read[i])) return bytes;
    const out = bytes.slice();
    for (const s of read[i].symbols) if (!s.missing && times.get(s.name) > 1 && !missing.has(s.name)) out[s.at] = (out[s.at] & ~3) | 2;
    // Of groups with the same name the linker keeps only one, so all of them get another first letter.
    for (const at of read[i].groups) out[at] = 65 + i;
    return out;
  });
}

export function createCompiler({ runClang, load }) {
  const objects = new Map(); // what it was made from -> object file
  // Lines that did not compile with few steps, and the limit that worked. The next run of the same program starts with that one.
  const known = new Map();

  async function clang(args, files) {
    let text = '';
    const decoder = new TextDecoder();
    const collect = (bytes) => { if (bytes && text.length < 200_000) text += decoder.decode(bytes, { stream: true }); };
    try { return { out: await runClang(args, files, { stdout: collect, stderr: collect, fetchProgress: () => {} }), text }; } catch (err) {
      // Seen with "struct node { ... } tree[45000000];": from C++20 on Clang writes down each element while compiling.
      if (/bad_alloc/.test(text)) throw Object.assign(new Error('it ran out of memory. A very big global array of a struct does that. Make the array smaller, or use a vector.'), { tooBig: true });
      if (typeof err?.code !== 'number') throw err; // otherwise Clang ended normally and refused the code
      return { out: null, text };
    }
  }

  async function objectOf(name, code, sources, std) {
    // The other files to compile cannot matter: readGrader() leaves out what another file includes.
    const seen = Object.entries(code).filter(([n]) => n === name || !sources.includes(n));
    const key = JSON.stringify([std, name, seen]);
    let made = objects.get(key);
    if (!made) {
      const files = { ...code, 'std.pch': await load(pchName(std)), inc: INC };
      const all = seen.map(([, text]) => text).join('\n');
      const failed = [];
      let level = Math.max(0, ...[...known].filter(([line]) => all.includes(line)).map(([, l]) => l));
      const build = async (options) => {
        for (;; level++) {
          const result = await clang(objectArgs(std, name, { ...options, steps: STEPS[level] }), files);
          if (result.out || level === STEPS.length - 1 || !needsSteps(level, all, result.text)) return result;
          failed.push(...failedLines(result.text, code));
        }
      };
      try { made = await build(); } catch (err) {
        if (!err.tooBig || std === 'c++17') throw err;
        made = await objectOf(name, code, sources, 'c++17'); // which leaves the array alone
        if (!made.out) throw err;
      }
      const names = made.out || OWN_CHOICE.test(code[name]) ? [] : [...new Set([...made.text.matchAll(CLASH)].map((m) => m[1]))];
      if (names.length) {
        files[name] = respell(names, code[name]);
        let other = await build();
        files[name] = code[name];
        if (!other.out) other = await build({ pch: false });
        if (other.out) made = other; // else the first messages are the clearest
      }
      if (made.out) for (const line of failed) known.set(line, level);
      if (!made.out) return made;
    }
    objects.delete(key); // to the end of the line
    objects.set(key, made);
    if (objects.size > KEEP) objects.delete(objects.keys().next().value);
    return made;
  }

  /** `code` = {name: text}, `sources` = the names to compile. Returns {wasm, output}; without `wasm` the code was refused. */
  return async function compile({ code, sources, std, memoryLimitMb }) {
    // The linker would let this pass, and the program would only abort.
    if (!Object.values(code).some((text) => /\bmain\b/.test(text))) return { output: 'There is no main() function.' };
    const made = [];
    for (const name of sources) made.push(await objectOf(name, code, sources, std));
    let text = made.map((m) => m.text.trim()).filter(Boolean).join('\n');
    let wasm;
    if (made.every((m) => m.out)) {
      const parts = sources.map((name, i) => made[i].out[`${name}.o`]);
      const files = { 'support.o': await load('support.o'), ...Object.fromEntries((sources.length > 2 ? separate(parts) : parts).map((o, i) => [`${sources[i]}.o`, o])) };
      let linked = await clang(linkArgs(memoryLimitMb, sources), files);
      // Judges count only the memory that a program touches, so solutions with far too big arrays do get accepted.
      if (TOO_SMALL.test(linked.text)) {
        linked = await clang(linkArgs(4096, sources), files);
        if (linked.out) linked.text = `The global arrays are bigger than the memory limit of ${memoryLimitMb} MB. That is fine only if the program leaves most of them unused.\n${linked.text}`;
      }
      wasm = linked.out?.['main.wasm'];
      text = [text, tidy(linked.text)].filter(Boolean).join('\n');
    }
    if (wasm) return { wasm, output: text };
    return { output: [...NOTES.filter(([re]) => re.test(text)).map(([, note]) => (typeof note === 'function' ? note(sources) : note)), text || 'The compiler stopped without a message.'].join('\n') };
  };
}
