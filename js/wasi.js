// The few WASI calls a contest program needs: stdin, stdout, stderr, clock, random and exit.
// There is no disk. Graders of older olympiads open "game.in" and "game.out", so a program may open files in one empty
// folder that lives in memory: reading an unknown *.in file gives the input, and what it writes is returned in `files`.
// (The grader of IOI13_artclass is the only one that calls its input "artclass.txt".)
const OUTPUT_CAP = 1024 * 1024;
const STDERR_CAP = 64 * 1024;
const EBADF = 8; const ENOENT = 44; const ENOSYS = 52; const ESPIPE = 70;
const ROOT = 3; // the folder's file descriptor
const INPUT_FILE = /(^|[^a-z])in(put)?([^a-z]|$)|^artclass\.txt$/i;
const FILE_CAP = 4 * 1024 * 1024; const MAX_FILES = 16;

class Exit { constructor(code) { this.code = code; } }
class TooMuchOutput {}
class Restart { constructor(word) { this.word = word; } }
const PROGRAM = 'program'; // its own name, argv[0]: the grader of JOI25_telepathy stops when there is none

function sink(cap) {
  const chunks = []; let size = 0;
  return {
    add(bytes) {
      const room = cap - size;
      if (room > 0) chunks.push(bytes.slice(0, room));
      size += bytes.length;
      return size <= cap;
    },
    text() {
      const all = new Uint8Array(Math.min(size, cap)); let at = 0;
      for (const c of chunks) { all.set(c, at); at += c.length; }
      return new TextDecoder().decode(all);
    },
  };
}

function explain(err) {
  const m = String(err?.message ?? err);
  if (err instanceof RangeError || /call stack/i.test(m)) return 'The recursion went too deep for the browser, which allows much less than Codeforces does. If it is not endless recursion, it may still work there.';
  if (/divide by zero|remainder by zero/i.test(m)) return 'Division by zero.';
  if (/divide result unrepresentable/i.test(m)) return 'Integer overflow in a division.';
  if (/out of bounds/i.test(m)) return 'The program used memory it does not own (often an array index out of range).';
  if (/unreachable/i.test(m)) return 'The program aborted. Common causes: an index outside a vector or string, reading from an empty container, a failed assert, a thrown exception, or running out of memory.';
  return m;
}

/** Some graders also write a file for a picture of the answer, such as "robot.bin". Its bytes would only be noise on the screen. */
function readable({ bytes, size }) {
  const part = bytes.subarray(0, Math.min(size, OUTPUT_CAP));
  if (part.some((b) => b < 32 && (b < 9 || b > 13))) return `(${size} bytes that are not text)`;
  return new TextDecoder().decode(part);
}

export async function runProgram(module, input, { onStart = () => {}, onOutput = () => {} } = {}) {
  const stdin = new TextEncoder().encode(input);
  const stdout = sink(OUTPUT_CAP); const stderr = sink(STDERR_CAP);
  let pos = 0; let memory;
  let args = [PROGRAM];
  const written = new Map(); // file name -> {bytes, size}
  const open = new Map(); // file descriptor -> {file, pos, append}
  const opened = new Set(); // names
  let nextFd = ROOT + 1;
  const string = (ptr, len) => new TextDecoder().decode(new Uint8Array(memory.buffer, ptr, len).slice());
  function put(entry, bytes) {
    const { file } = entry;
    const at = entry.append ? file.size : entry.pos;
    const end = at + bytes.length;
    if (end > FILE_CAP) throw new TooMuchOutput();
    if (end > file.bytes.length) { const more = new Uint8Array(Math.max(end, file.bytes.length * 2, 1024)); more.set(file.bytes); file.bytes = more; }
    file.bytes.set(bytes, at);
    file.size = Math.max(file.size, end);
    entry.pos = end;
  }
  const view = () => new DataView(memory.buffer);
  const eachIov = (ptr, count, use) => {
    for (let i = 0; i < count; i++) {
      const v = view();
      if (use(new Uint8Array(memory.buffer, v.getUint32(ptr + i * 8, true), v.getUint32(ptr + i * 8 + 4, true))) === false) break;
    }
  };
  const zeroCounts = (a, b) => { view().setUint32(a, 0, true); view().setUint32(b, 0, true); return 0; };

  const calls = {
    fd_write(fd, iovs, count, wrote) {
      const entry = open.get(fd);
      if (entry ? !entry.write : fd !== 1 && fd !== 2) return EBADF;
      let total = 0; let fits = true;
      if (entry) {
        eachIov(iovs, count, (b) => { total += b.length; put(entry, b); });
        view().setUint32(wrote, total, true);
        return 0;
      }
      eachIov(iovs, count, (b) => { total += b.length; fits = (fd === 1 ? stdout : stderr).add(b) && fits; });
      view().setUint32(wrote, total, true);
      if (fd === 1) { if (!fits) throw new TooMuchOutput(); onOutput(stdout.text); }
      return 0;
    },
    fd_read(fd, iovs, count, nread) {
      const entry = open.get(fd);
      if (entry) {
        const from = entry.pos;
        eachIov(iovs, count, (b) => {
          const part = entry.file.bytes.subarray(entry.pos, Math.min(entry.file.size, entry.pos + b.length));
          b.set(part); entry.pos += part.length;
          return part.length === b.length;
        });
        view().setUint32(nread, entry.pos - from, true);
        return 0;
      }
      if (fd !== 0) return EBADF;
      const from = pos;
      eachIov(iovs, count, (b) => {
        const part = stdin.subarray(pos, pos + b.length);
        b.set(part); pos += part.length;
        return part.length === b.length;
      });
      view().setUint32(nread, pos - from, true);
      return 0;
    },
    fd_fdstat_get(fd, ptr) {
      const file = open.has(fd);
      if (fd > ROOT && !file) return EBADF;
      const v = view();
      for (let i = 0; i < 24; i++) v.setUint8(ptr + i, 0);
      v.setUint8(ptr, fd === ROOT ? 3 : file ? 4 : 2); // stdin and stdout are character devices, so programs flush as they would in a terminal or pipe
      v.setBigUint64(ptr + 8, file || fd === ROOT ? 0x1fffffffn : 0x4an, true); // else read, write, poll
      v.setBigUint64(ptr + 16, fd === ROOT ? 0x1fffffffn : 0n, true);
      return 0;
    },
    fd_seek(fd, offset, whence, ptr) {
      const entry = open.get(fd);
      if (!entry) return ESPIPE;
      const to = Number(offset) + [0, entry.pos, entry.file.size][whence];
      if (!(to >= 0)) return 28; // EINVAL
      entry.pos = to;
      view().setBigUint64(ptr, BigInt(to), true);
      return 0;
    },
    fd_close(fd) { open.delete(fd); return 0; },
    // freopen("towns.in", "r", stdin) puts the new file in the place of the old one.
    fd_renumber(from, to) {
      if (!open.has(from)) return EBADF;
      open.set(to, open.get(from)); open.delete(from);
      return 0;
    },
    fd_prestat_get(fd, ptr) {
      if (fd !== ROOT) return EBADF;
      view().setUint32(ptr, 0, true); view().setUint32(ptr + 4, 1, true);
      return 0;
    },
    fd_prestat_dir_name(fd, ptr) { view().setUint8(ptr, 0x2f); return 0; },
    path_open(root, dirflags, ptr, len, oflags, rights, inheriting, fdflags, result) {
      if (root !== ROOT) return EBADF;
      const name = string(ptr, len).replace(/^\.?\//, '');
      if (/^(con|nul|dev\/.*)$/i.test(name)) return ENOENT; // a terminal is not a file, so these leave stdin and stdout as they are
      const write = Boolean(BigInt(rights) & 0x40n);
      let file = written.get(name);
      if (!file) {
        if (oflags & 1) { // create
          if (written.size >= MAX_FILES) return 41; // too many files
          written.set(name, file = { bytes: new Uint8Array(0), size: 0 });
        } else if (!write && INPUT_FILE.test(name)) file = { bytes: stdin, size: stdin.length };
        else return ENOENT;
      } else if (oflags & 8) Object.assign(file, { bytes: new Uint8Array(0), size: 0 }); // truncate
      opened.add(name);
      open.set(nextFd, { file, pos: 0, write, append: Boolean(fdflags & 1) });
      view().setUint32(result, nextFd++, true);
      return 0;
    },
    path_filestat_get(root, flags, ptr, len, out) {
      const name = string(ptr, len).replace(/^\.?\//, '');
      const file = written.get(name);
      if (root !== ROOT || (!file && name !== PROGRAM && name)) return ENOENT;
      const v = view();
      for (let i = 0; i < 64; i++) v.setUint8(out + i, 0);
      v.setUint8(out + 16, name ? 4 : 3); // a file, or the folder itself
      v.setBigUint64(out + 32, BigInt(file?.size ?? 0), true);
      return 0;
    },
    args_sizes_get(count, size) {
      view().setUint32(count, args.length, true); view().setUint32(size, args.join(' ').length + 1, true);
      return 0;
    },
    args_get(pointers, at) {
      for (const [i, arg] of args.entries()) {
        view().setUint32(pointers + 4 * i, at, true);
        new Uint8Array(memory.buffer).set(new TextEncoder().encode(`${arg}\0`), at);
        at += arg.length + 1;
      }
      return 0;
    },
    // Ours, for graders that call execl() on themselves: the program starts again with this word, and only its files are still there.
    restart(ptr) {
      const bytes = new Uint8Array(memory.buffer);
      throw new Restart(string(ptr, bytes.indexOf(0, ptr) - ptr));
    },
    environ_sizes_get: zeroCounts, environ_get: () => 0,
    clock_res_get(id, ptr) { view().setBigUint64(ptr, 1000n, true); return 0; },
    clock_time_get(id, precision, ptr) {
      const ms = id === 0 ? performance.timeOrigin + performance.now() : performance.now();
      view().setBigUint64(ptr, BigInt(Math.round(ms * 1e6)), true);
      return 0;
    },
    random_get(ptr, len) {
      for (let i = 0; i < len; i += 65536) crypto.getRandomValues(new Uint8Array(memory.buffer, ptr + i, Math.min(65536, len - i)));
      return 0;
    },
    sched_yield: () => 0,
    proc_exit(code) { throw new Exit(code); },
  };
  const imports = {};
  for (const { module: ns, name } of WebAssembly.Module.imports(module)) (imports[ns] ??= {})[name] = calls[name] ?? (() => ENOSYS);

  const result = { status: 'ran', exitCode: 0, timeMs: 0 };
  let note = '';
  let begin = performance.now();
  try {
    let instance = await WebAssembly.instantiate(module, imports);
    onStart();
    begin = performance.now();
    while (instance) {
      memory = instance.exports.memory;
      try { instance.exports._start(); instance = null; } catch (err) {
        if (!(err instanceof Restart)) throw err;
        args = [PROGRAM, err.word];
        open.clear();
        instance = await WebAssembly.instantiate(module, imports);
      }
    }
  } catch (err) {
    if (err instanceof Exit) {
      result.exitCode = err.code;
      if (err.code) { result.status = 'crashed'; note = `The program ended with exit code ${err.code}.`; }
    } else if (err instanceof TooMuchOutput) {
      Object.assign(result, { status: 'output_limit', exitCode: null });
    } else {
      Object.assign(result, { status: 'crashed', exitCode: null });
      const said = stderr.text();
      if (/bad_alloc/.test(said)) note = 'The program ran out of memory.';
      else if (!/exception was thrown|assertion/i.test(said)) note = explain(err);
    }
  }
  result.timeMs = Math.round(performance.now() - begin);
  result.stdout = stdout.text();
  result.files = [...written].map(([name, f]) => ({ name, text: readable(f) }));
  result.opened = [...opened];
  result.stderr = [stderr.text().trimEnd(), note].filter(Boolean).join('\n');
  return result;
}
