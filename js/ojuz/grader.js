// Reads what an oj.uz attachment (a ZIP) offers: the file with the function to fill in, the official grader, and the samples.
// Pure: `entries` is [{path, text}], and nothing here touches the network or the page.
import { FORGOTTEN } from './additions.js';

const base = (p) => p.slice(p.lastIndexOf('/') + 1);
const dir = (p) => p.slice(0, Math.max(0, p.lastIndexOf('/')));
const stem = (n) => n.replace(/\.[^.]*$/, '');
const isSource = (n) => /\.(cpp|cc|cxx|c)$/i.test(n);
const isHeader = (n) => /\.(h|hh|hpp|inc)$/i.test(n);
const isGrader = (n) => isSource(n) && /grader|stub/i.test(n);
/** A header with the whole grader in it, main() too (BOI18_homecoming, balkan11_cmp). */
const isWhole = (f) => isHeader(f.name) && /\bmain\s*\(\s*(void)?\s*\)\s*\{/.test(f.text.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, ''));
const isJunk = (p) => /(^|\/)(__MACOSX\/|\.)/.test(p);
const withoutComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
const includesOf = (text) => [...text.matchAll(/^\s*#\s*include\s*"([^"]+)"/gm)].map((m) => base(m[1]));
const hasMain = (text) => /\bmain\s*\(/.test(withoutComments(text));
/** "avoid_sample.cpp" stands for avoid.cpp, but answers the example of the statement: its code is not for showing. */
const SAMPLE = /[-_.](sample|example|solution)$/i;

/** Which C++ folder of the package to use: the one with the C++ grader, else a C one, else one with a header. */
function cppFolder(files) {
  const score = (d) => {
    const names = files.filter((f) => dir(f.path) === d).map((f) => base(f.path));
    let s = 0;
    if (names.some((n) => isGrader(n) && !/\.c$/i.test(n))) s += 8;
    else if (names.some(isGrader)) s += 4;
    if (names.some(isHeader)) s += 2;
    if (/(^|\/)(cpp|c\+\+|cxx)$/i.test(d)) s += 1;
    if (files.some((f) => dir(f.path) === d && /#\s*include\s*<jpeglib/.test(f.text))) s -= 1; // IOI13_artclass also has a version without that library
    return names.some((n) => isSource(n) || isHeader(n)) ? s : 0;
  };
  const best = [...new Set(files.map((f) => dir(f.path)))].map((d) => [score(d), d]).sort((a, b) => b[0] - a[0] || a[1].length - b[1].length)[0];
  return best && best[0] > 1 ? best[1] : null;
}

/** Official samples that do not fit their own grader, by the header in the package. */
const SLIPS = {
  // IOI16: the input starts with "4 1", but the grader reads only the 4 there and would take the 1 for the first speed.
  'railroad.h': (s) => { s.input = s.input.replace(/^(\d+) \d+\n/, '$1\n'); },
  // IOI20: the answers belong to other inputs.
  'routers.h': (s) => { s.output = null; },
  // IOI20: "OK" comes from the judge and not from the grader.
  'gift.h': (s) => { s.output = s.output?.replace(/^OK\n/, '') ?? null; },
  // IOI14: the answers are copies of the input, and the grader prints "Correct".
  'rail.h': (s) => { s.output = null; },
  // CEOI20: the grader compares with the right answers, which are missing in the input. These are the ones of the statement.
  'potion.cpp': (s) => { s.input = s.input.replace(/\n0 3 4\n3 0 8\n0 5 5\n3 0 11\s*$/, '\n0 3 4 26\n3 0 8 0\n0 5 5 1000000000\n3 0 11 14\n'); },
  // IOI15: the grader also prints how many questions were asked, so no output is ever the same.
  'scales.h': (s) => { s.output = null; },
};

const IN_NAME = /(^|[-_])in(?:put)?(?=[-_.].*txt$)/i;

/** Samples: 01.in + 01.out, 01 + 01.a, grader.in.1 + grader.expect.1. An input without an answer keeps output null. */
export function readSamples(entries) {
  const found = [];
  const tasks = new Set(entries.map((e) => base(e.path)).filter(isSource).map(stem));
  const files = new Map(entries.filter((e) => !isJunk(e.path)).map((e) => [e.path, e.text]));
  for (const [path, input] of files) {
    const at = dir(path) ? `${dir(path)}/` : '';
    const name = base(path);
    let answers = null;
    let m;
    // IOI 2015: the grader itself reads "boxes.in" and writes "boxes.out", so that file is only what the empty starting code gave.
    if ((m = /^(.+)\.in$/i.exec(name)) && tasks.has(m[1])) answers = [];
    else if ((m = /^(.+)\.in(\.txt)?$/i.exec(name))) answers = ['out', 'a', 'ans', 'expect', 'sol', 'ok'].flatMap((x) => [`${m[1]}.${x}`, `${m[1]}.${x}.txt`]);
    else if (/^example\.txt$/i.test(name)) answers = [];
    // JOI: sample-01-in.txt, sample-in-01.txt and sample-in.txt with "out" for the answer; input_01.txt in Output Only problems.
    else if (IN_NAME.test(name)) answers = ['out', 'output', 'ans', 'answer'].map((x) => name.replace(IN_NAME, `$1${x}`));
    // JOI: sample-01.txt or 01.txt, alone or in the folders "in" and "out".
    else if (/^(sample-)?\d+\.txt$/i.test(name) && !/(^|\/)out\/$/.test(at)) answers = /(^|\/)in\/$/.test(at) ? [`../out/${name}`] : [];
    // input0.txt + output0.txt (CEOI 2020)
    else if ((m = /^(|.*[-_.])in(put)?([-_.]?\d*)\.txt$/i.exec(name))) answers = ['out', 'output', 'ans', 'answer'].map((x) => `${m[1]}${x}${m[3]}.txt`);
    // sample1.txt next to a stub (NOI23_toxic, NOI24_toxic)
    else if (/^sample\d+\.txt$/i.test(name) && entries.some((e) => isGrader(base(e.path)))) answers = [];
    else if ((m = /^(.+)\.in\.(\d+\w?)$/i.exec(name))) answers = ['expect', 'out', 'ans'].map((x) => `${m[1]}.${x}.${m[2]}`);
    else if (/^\d+$/.test(name)) answers = ['a', 'out', 'ans'].map((x) => `${name}.${x}`);
    // IOI13_artclass: pictures as numbers, in folders with the answer.
    const style = /^style-(\d)-\d+\.txt$/.exec(name)?.[1];
    if (style) answers = [];
    if (!answers) continue;
    if (/^\d+$/.test(name) && !answers.some((a) => files.has(at + a))) continue;
    // An empty answer says that there is none (APIO24_show, JOI19_minerals).
    const answer = style ?? answers.map((a) => files.get((at + a).replace(/[^/]+\/\.\.\//, ''))).find((t) => t?.trim());
    if (!input.trim() && answer === undefined) continue; // IOI 2013 has empty files to paste an input into
    found.push({ path, input: input.replace(/\r\n/g, '\n'), output: answer === undefined ? null : answer.replace(/\r\n/g, '\n') });
  }
  found.sort((a, b) => a.path.localeCompare(b.path, 'en', { numeric: true }));
  const slip = Object.entries(SLIPS).find(([header]) => entries.some((e) => base(e.path) === header))?.[1];
  if (slip) found.forEach(slip);
  const seen = new Map();
  for (const s of found) {
    const old = seen.get(s.input);
    if (!old) seen.set(s.input, s);
    else if (old.output === null) old.output = s.output;
  }
  return [...seen.values()].map(({ input, output }) => ({ input, output }));
}

/** The one official grader that no compiler accepts: IOI12_scrivener uses `tmp` without declaring it. Only that word is added. */
function repair(text) {
  if (/\btmp = scanf\b/.test(text) && !/\bint\s[^;()]*\btmp\b/.test(text)) {
    return text.replace('int cmd_num;', 'int cmd_num, tmp; // CF Practice: added "tmp", which the official grader does not declare');
  }
  // APIO26_party: the grader starts itself again for each step, so that nothing stays in memory. wasi.js does that for this function.
  const start = /\bexecl\((?:[^;()]|\(\))*?"(\w+)",\s*(?:nullptr|NULL|0)\)/;
  return start.test(text) ? `extern "C" __attribute__((import_module("cf_practice"), import_name("restart"))) int cf_practice_restart(const char *);\n${
    text.replace(start, 'cf_practice_restart("$1") /* CF Practice: was $& */')}` : text;
}

/**
 * A library with functions for the person's own main() to call, such as trilib.c + trilib.h: the other way round from a grader.
 * It is a source without main() and has or includes a header that is not the one of the file to hand in.
 */
function readLibrary(headers, sources, wanted) {
  if (wanted.length !== 1 || /^main\./i.test(wanted[0])) return null;
  const own = stem(wanted[0]);
  const names = headers.map((f) => f.name).filter((n) => stem(n) !== own);
  const libraries = sources.filter((f) => stem(f.name) !== own && !hasMain(f.text) && names.some((n) => stem(n) === stem(f.name) || includesOf(f.text).includes(n)));
  if (!libraries.length) return null;
  return {
    hand: [{ name: wanted[0], text: null }],
    files: Object.fromEntries([...headers.map((f) => [f.name, f.text]), ...libraries.map((f) => {
      // libmean.c leaves out its header, but only that says `extern "C"`, so C++ would not find the functions.
      const header = names.find((n) => stem(n) === stem(f.name) && !includesOf(f.text).includes(n));
      return [f.name, header ? `#include "${header}" // CF Practice: added\n${f.text}` : f.text];
    })]),
    sources: [...libraries.map((f) => f.name), wanted[0]],
  };
}
/** Whether readGrader() found a library and not a grader. */
export const isLibrary = (grader) => !Object.entries(grader.files).some(([n, text]) => isGrader(n) || hasMain(text));
/** Whether code asks for the library, by its header or by a function of it. Otherwise it is a program of its own (CEOI20_chessrush only offers some help). */
export const usesLibrary = (grader, code) => includesOf(code).some((n) => n in grader.files)
  || Object.entries(grader.files).filter(([n]) => isHeader(n)).flatMap(([, text]) => prototypes(text))
    .some(([, , fn]) => new RegExp(`\\b${fn}\\s*\\(`).test(withoutComments(code)) && !defines(code, fn));

/**
 * What to compile. `wanted` are the names of the files to hand in, as oj.uz states them (["nile.cpp"]).
 * Returns { hand: [{name, text}], files: {name: text}, sources: [names] } or null when there is no grader.
 */
export function readGrader(entries, wanted = []) {
  const all = entries.filter((e) => !isJunk(e.path));
  for (const e of [...all]) {
    const [name, text] = FORGOTTEN[base(e.path)] ?? [];
    if (name && !all.some((x) => base(x.path) === name)) all.push({ path: e.path.slice(0, -base(e.path).length) + name, text });
  }
  const folder = cppFolder(all);
  if (folder === null) return null;
  const files = all.filter((e) => dir(e.path) === folder).map((e) => ({ name: base(e.path), text: e.text.replace(/\r\n/g, '\n') }));
  // The same program is often there as C and as C++.
  const twice = (n) => /\.c$/i.test(n) && files.some((f) => f.name !== n && stem(f.name) === stem(n) && isSource(f.name));
  const sources = files.filter((f) => isSource(f.name) && !twice(f.name));
  let graders = sources.filter((f) => isGrader(f.name) && !wanted.includes(f.name));
  // JOI15_memory has a simple grader and a strict one that checks all rules: only one can have the main().
  const mains = graders.filter((f) => /\bmain\s*\(/.test(f.text)).sort((a, b) => b.text.length - a.text.length);
  graders = graders.filter((f) => !mains.slice(1).includes(f));
  const headers = files.filter((f) => isHeader(f.name));
  if (!graders.length && !headers.some(isWhole)) return readLibrary(headers, sources, wanted);
  let names = wanted;
  const samples = sources.filter((f) => SAMPLE.test(stem(f.name)) && wanted.includes(f.name.replace(/(.*)\./, (all, x) => `${x.replace(SAMPLE, '')}.`)));
  // Without a stated name, or when the site calls the file something else ("Main.cpp"): the one that belongs to a header.
  if (!names.length || (names.length === 1 && !samples.length && !files.some((f) => f.name === names[0]))) {
    const rest = sources.filter((f) => !isGrader(f.name));
    const paired = rest.filter((f) => headers.some((x) => stem(x.name) === stem(f.name)));
    const found = (paired.length ? paired : rest.slice(0, 1)).map((f) => f.name);
    if (!found.length && !graders.length) found.push(`${stem(headers.find(isWhole).name)}.cpp`); // only the header is there
    if (!names.length || found.length === 1) names = found;
  }
  if (!names.length) return null;
  const hand = names.map((name) => ({ name, text: files.find((f) => f.name === name)?.text ?? emptied(samples, name, headers, graders) }));
  const kept = [...headers, ...graders];
  const included = new Set(kept.flatMap((f) => includesOf(f.text)));
  return {
    hand,
    files: Object.fromEntries(kept.map((f) => [f.name, repair(f.text)])),
    // A file that another one includes must not be compiled on its own as well.
    sources: [...graders.map((f) => f.name), ...names].filter((n) => !included.has(n)),
  };
}

// ---- the editor's text ----

const marker = (name) => `// ===== ${name} =====`;
const MARK = /^\/\/ ===== (\S+) =====[ \t]*$/;

const emptyBody = (type) => (/^\s*(static\s+|extern\s+)?void\s*$/.test(type) ? '{\n\n}' : '{\n  return {};\n}');

/**
 * The official file with empty functions. JOI fills its files with calls, variables and helpers that only show how the grader
 * is used (JOI17_park even answers the example), and the person would have to delete all of it.
 */
function blanked(text, files) {
  const plain = text.replace(/\/\*[\s\S]*?\*\/|\/\/.*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g, (m) => m.replace(/[^\n]/g, ' ')); // same length
  const known = new Set(Object.values(files).join('\n').match(/[A-Za-z_]\w*/g));
  const lines = [];
  const functions = [];
  let more = false;
  for (let at = 0; (at += plain.slice(at).search(/\S|$/)) < plain.length;) {
    if (plain[at] === '#') {
      const end = at + /^(.*\\\r?\n)*.*/.exec(plain.slice(at))[0].length;
      lines.push(text.slice(at, end).trimEnd());
      at = end;
      continue;
    }
    let end = at;
    while (end < plain.length && !/[;{]/.test(plain[end])) end++;
    const head = plain.slice(at, end);
    if (plain[end] !== '{') {
      if (/^(using|typedef)\b/.test(head)) lines.push(text.slice(at, end + 1));
      else more = true;
      at = end + 1;
      continue;
    }
    if (/^(struct|class|enum|union|template)\b/.test(head)) return text; // a function may need it
    const open = end;
    for (let depth = 0; end < plain.length; end++) if (plain[end] === '{') depth++; else if (plain[end] === '}' && --depth === 0) break;
    const [, type, name] = /^([\w:<>,&*\s]*?[\s&*>])([A-Za-z_]\w*)\s*\([^()]*\)\s*$/.exec(head) ?? [];
    if (name && known.has(name) && !/^static\b/.test(type)) {
      // Empty already, or it returns a plain value such as `0` or `std::vector<int>(Q)` of its own parameters.
      const value = /^\s*(?:return\b([^;{]*|\s*\{\s*0?\s*\}\s*);\s*)?$/.exec(plain.slice(open + 1, end));
      const simple = value && !text.slice(open, end).includes('"') && !(value[1] ?? '').match(/[A-Za-z_]\w*/g)?.some((w) => !new RegExp(`\\b(${w})\\b`).test(`${head} true false`));
      more ||= !simple;
      functions.push(simple ? text.slice(at, end + 1) : `${text.slice(at, open).trimEnd()} ${emptyBody(type)}`);
    } else more = true;
    at = end + 1;
  }
  return more && functions.length ? `${[lines.join('\n'), ...functions].filter(Boolean).join('\n\n')}\n` : text;
}

/** [, type, name, parameters] of every function that a header declares. */
const prototypes = (header) => [...withoutComments(header).replace(/^\s*#(.*\\\n)*.*$/gm, '').replace(/extern\s+"C"\s*\{?/g, '')
  .replace(/\{(?:[^{}]|\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\})*\}/g, '{}') // the code of a grader in the header is not a prototype
  .matchAll(/([A-Za-z_][\w:<>,&*\s]*?[\s&*>])([A-Za-z_]\w*)\s*\(([^()]*)\)\s*;/g)];
const defines = (text, fn) => new RegExp(`\\b${fn}\\s*\\(([^;{}()]*)\\)\\s*\\{`).exec(withoutComments(text));

/** The functions of a sample solution without their code. */
function emptied(samples, name, headers, graders) {
  const from = samples.find((f) => stem(f.name).replace(SAMPLE, '') === stem(name));
  return from ? stubFor(name, Object.fromEntries([...headers, ...graders].map((f) => [f.name, f.text])), from.text) : null;
}

/**
 * Prototypes in a header, for when the package has no file to fill in. The header may also declare functions of the grader; those are
 * left out. `sample` has the same functions with names for the parameters.
 */
function stubFor(name, files, sample = '') {
  const header = Object.keys(files).find((n) => isHeader(n) && stem(n) === stem(name));
  if (!header) return null;
  const given = Object.entries(files).filter(([n]) => isSource(n)).map(([, t]) => t);
  const functions = prototypes(files[header])
    .filter(([, , fn]) => !given.some((t) => defines(t, fn)))
    .map(([, type, fn, args]) => [, type, fn, defines(sample, fn)?.[1] ?? args])
    .map(([, type, fn, args]) => `${type.replace(/\s+/g, ' ').replace(/^ |extern /g, '')}${fn}(${args.replace(/\s+/g, ' ').trim()}) ${emptyBody(type)}`);
  return functions.length ? `#include "${header}"\n\n${functions.join('\n\n')}\n` : null;
}

/** The code a problem starts with: its own file(s) with the function(s) to fill in. `empty` leaves only the empty functions of them. */
export function starterFor(grader, { empty = false } = {}) {
  if (!grader) return null;
  if (isLibrary(grader)) {
    const headers = Object.keys(grader.files).filter(isHeader).map((n) => `#include "${n}"\n`).join('');
    return `#include <bits/stdc++.h>\n${headers}using namespace std;\n\nint main() {\n\n}\n`;
  }
  const parts = grader.hand.map(({ name, text }) => ({ name, text: (empty && text ? blanked(text, grader.files) : text) ?? stubFor(name, grader.files) ?? `// ${name}\n` }));
  return joinFiles(parts);
}

export function joinFiles(parts) {
  if (parts.length === 1) return parts[0].text;
  return parts.map((p) => `${marker(p.name)}\n${p.text.trimEnd()}\n`).join('\n');
}

/** Cuts the editor's text back into the files to hand in. Throws when a file is missing. */
export function splitFiles(source, names, { keepLines = false } = {}) {
  if (names.length <= 1) return [{ name: names[0] ?? 'main.cpp', text: source }];
  const lines = source.split('\n');
  const starts = lines.flatMap((l, i) => { const m = MARK.exec(l.replace(/\r$/, '')); return m && names.includes(m[1]) ? [{ name: m[1], at: i }] : []; });
  for (const name of names) {
    const n = starts.filter((s) => s.name === name).length;
    if (n !== 1) throw new Error(n ? `The line "${marker(name)}" is there twice.` : `The line "${marker(name)}" is missing. It shows where ${name} starts.`);
  }
  const before = lines.slice(0, starts[0].at).join('\n').trim();
  if (before) throw new Error(`Move the code above "${marker(starts[0].name)}" below that line. Each file is compiled on its own.`);
  return names.map((name) => {
    const i = starts.findIndex((s) => s.name === name);
    const text = lines.slice(starts[i].at + 1, starts[i + 1]?.at).join('\n');
    // Blank lines in front make the compiler's line numbers match the editor.
    return { name, text: keepLines ? '\n'.repeat(starts[i].at + 1) + text : text };
  });
}
