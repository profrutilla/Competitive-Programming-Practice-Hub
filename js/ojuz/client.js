// All reading of oj.uz. The person's own sign-in applies because the browser adds it; cookies are never read here.
// Submission pages are behind a "checking your browser" page, so they are never fetched: submit.js reads them in the person's tab.
import * as parse from './parse.js';
import { OjError } from './errors.js';
import { EXAMPLES, WITHOUT_GRADER } from './additions.js';
import { isLibrary, readGrader, readSamples, starterFor } from './grader.js';
import { isArchive, unpack } from './archive.js';

export { OjError };

const { SITE, FILES } = parse;
const MAX_ARCHIVE = 40 * 1024 * 1024;
const MAX_PDF = 25 * 1024 * 1024;
const MAX_TEXT = 4 * 1024 * 1024; // a bigger sample file would only slow the page down
const MAX_PICTURE = 1_100_000; // IOI13_artclass has 36 pictures as numbers; the two smallest are enough to run
const MAX_ATTACHMENTS = 32;
const MAX_PROBLEM_BYTES = 64 * 1024 * 1024;

export async function readFileBytes(res, limit) {
  const tooBig = () => new OjError('unknown', 'The file is too big.');
  if (Number(res.headers.get('content-length')) > limit) throw tooBig();
  if (!res.body) return new Uint8Array();
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        reader.cancel().catch(() => {});
        throw tooBig();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

function base64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(s);
}

/** Everything can be replaced for tests. */
export function createClient({
  fetch = (...args) => globalThis.fetch(...args),
  parseDocument = (html) => new DOMParser().parseFromString(html, 'text/html'),
  parser = parse,
  now = () => Date.now(),
  online = () => globalThis.navigator?.onLine !== false,
  // False right after an update until the extension is reloaded, or when the person limited its site access.
  allowed = async () => (await globalThis.chrome?.permissions?.contains({ origins: [`${SITE}/*`, `${FILES}/*`] }).catch(() => true)) ?? true,
  gapMs = 500,
  timeoutMs = 30_000,
} = {}) {
  let tail = Promise.resolve();
  let lastStart = -Infinity;

  /** One request at a time, with a pause between them. */
  function request(url, use) {
    const run = tail.then(async () => {
      for (let left; (left = lastStart + gapMs - performance.now()) > 0;) await new Promise((r) => setTimeout(r, left));
      lastStart = performance.now();
      if (!online()) throw new OjError('offline', 'You are offline.');
      const abort = new AbortController();
      let timer;
      const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new OjError('timeout', 'oj.uz did not answer in time.')), timeoutMs); });
      try {
        return await Promise.race([late, (async () => {
          let res;
          try { res = await fetch(url, { ...(url.startsWith(`${SITE}/`) ? { credentials: 'include', cache: 'no-cache' } : { credentials: 'omit' }), signal: abort.signal }); } catch {
            if (!await allowed()) throw new OjError('offline', 'The browser does not let CF Practice open oj.uz. Click the reload arrow on CF Practice at chrome://extensions, and check there that its site access includes oj.uz and static.oj.uz.');
            throw new OjError('offline', 'Could not reach oj.uz. Check your internet connection.');
          }
          return use(res);
        })()]);
      } finally { clearTimeout(timer); abort.abort(); }
    });
    tail = run.catch(() => {});
    return run;
  }

  const page = (path, read) => request(SITE + path, async (res) => {
    const html = await res.text();
    if (/_cf_chl_opt|<title>Just a moment/i.test(html)) throw new OjError('challenge', 'oj.uz wants to check your browser first. Open https://oj.uz in a tab, wait until it shows, then try again.');
    if (/^\/login\b/.test(new URL(res.url || SITE).pathname)) throw new OjError('login_required', 'oj.uz asks you to sign in.');
    if (res.status === 404) throw new OjError('not_found', 'oj.uz has no such page.');
    if (res.status !== 200) throw new OjError('unknown', `oj.uz answered with error ${res.status}. Try again later.`);
    try { return read(parseDocument(html)); } catch (err) {
      if (err instanceof OjError) throw err;
      throw new OjError('form_changed', `The oj.uz page is not as expected (${err.message}).`);
    }
  });
  const file = (url, limit) => request(url, async (res) => {
    if (res.status !== 200) throw new OjError(res.status === 404 ? 'not_found' : 'unknown', `oj.uz answered with error ${res.status} for a file.`);
    return readFileBytes(res, limit);
  });

  async function readArchive({ name, url }, limit) {
    // Leaves out other languages, pictures, and big files that are neither a sample nor an answer.
    const wanted = (path, size) => !/\.(java|pas|py|class|jar|pdf|exe|o|png|jpe?g)$/i.test(path)
      && size <= (/\.(in|out|a|ans|expect)\b|(in|out)(put)?[-_.]?\d*\.txt$|(^|[-_/])(in|out)(put)?[-_./][^/]*\.txt$/i.test(path) ? MAX_TEXT : /\/style-\d-\d+\.txt$/.test(path) ? MAX_PICTURE : 200_000);
    const { size, files } = await unpack(name, await file(url, MAX_ARCHIVE), wanted, Math.min(MAX_ARCHIVE, limit));
    const text = new TextDecoder();
    const entries = files.filter((f) => !f.bytes.subarray(0, 4000).includes(0)).map((f) => ({ path: f.path, text: text.decode(f.bytes) }));
    return { size, entries };
  }

  return {
    /** The rounds of one series of olympiads.js, newest first, and the problems of those that this page shows already. update.js reads the list with this. */
    loadRounds: (series) => page(`/problems/source/${series.slug}`, (doc) => {
      const rounds = parser.parseRounds(doc, series);
      return { account: parser.accountOf(doc), rounds, shown: parser.parseShown(doc, rounds) };
    }),
    loadRound: (round) => page(`/problems/source/${round.id}`, (doc) => ({ account: parser.accountOf(doc), tasks: parser.parseRound(doc, round) })),
    loadProfile: (name) => page(`/profile/${encodeURIComponent(name)}`, (doc) => parser.parseProfile(doc)),

    /** Statement, grader, samples and starter code of one problem, ready to be kept. */
    async loadProblem(alias, onProgress = () => {}) {
      if (!parser.ALIAS.test(alias)) throw new OjError('not_found', 'That is not an oj.uz problem.');
      const { account, handIn, attachments, pdfUrl, statement } = await page(`/problem/view/${alias}`, (doc) => parser.parseProblem(doc, alias, now()));
      let remaining = MAX_PROBLEM_BYTES;
      if (pdfUrl) {
        onProgress('Getting the statement (a PDF) from oj.uz.');
        const pdf = await file(pdfUrl, MAX_PDF);
        remaining -= pdf.byteLength;
        // Anything else would be kept as the statement and never show.
        if (!new TextDecoder('latin1').decode(pdf.subarray(0, 1024)).includes('%PDF-')) throw new OjError('unknown', 'The statement that oj.uz sent is not a PDF.');
        statement.pdf = base64(pdf);
        statement.pdfUrl = pdfUrl;
      }
      const archives = attachments.filter((a) => isArchive(a.name));
      const single = attachments.filter((a) => /\.(cpp|cc|h|hpp)$/i.test(a.name));
      statement.attachments = attachments;
      if (archives.length || single.length) onProgress('Getting the grader and the samples from oj.uz.');
      let entries = [];
      let grader = null;
      try {
        if (archives.length + single.length > MAX_ATTACHMENTS) throw new OjError('unknown', 'The problem has too many grader or sample attachments.');
        for (const archive of archives) {
          const { size, entries: got } = await readArchive(archive, remaining);
          remaining -= size;
          grader ??= readGrader(got, handIn);
          entries = entries.concat(got);
        }
        if (!grader && single.length) {
          for (const { name, url } of single) {
            const bytes = await file(url, Math.min(MAX_TEXT, remaining));
            remaining -= bytes.byteLength;
            entries.push({ path: name, text: new TextDecoder().decode(bytes) });
          }
          grader = readGrader(entries, handIn);
        }
      } catch (err) {
        if (['timeout', 'offline'].includes(err.code)) throw err;
        statement.attachmentError = err.message; // the statement alone is still useful
      }
      if (grader) {
        statement.starter = starterFor(grader, { empty: alias.startsWith('JOI') }); // the files of IOI are short and fine as they are
        statement.grader = { files: grader.files, sources: grader.sources, hand: grader.hand.map((f) => f.name) };
      } else if (handIn.length > 1) statement.handIn = handIn;
      const template = !grader && entries.find((e) => single.some((a) => a.name === e.path) && /\bmain\s*\(/.test(e.text));
      if (template) statement.starter = template.text.replace(/\r\n/g, '\n');
      else if (!grader && WITHOUT_GRADER[alias]) statement.starter = WITHOUT_GRADER[alias];
      const samples = readSamples(entries);
      // Samples with answers show that programs read and print as usual, so the library is only an offer.
      if (grader && isLibrary(grader) && samples.some((s) => s.output !== null)) delete statement.starter;
      if (samples.length) statement.samples = samples;
      else if (grader && !statement.samples.length && EXAMPLES[alias]) statement.samples = EXAMPLES[alias].map(([input, output = null]) => ({ input, output }));
      return { account, statement };
    },
  };
}

export const { loadRounds, loadRound, loadProfile, loadProblem } = createClient();
