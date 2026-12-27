// Draws a PDF statement inside the page. Only pages near the screen are kept drawn, and they are drawn again when the width changes.
import { h } from '../dom.js';
import { readPages } from './pdf-samples.js';

const HOME = '/vendor/pdfjs/';
const NEAR = '2000px 0px'; // above and below the visible part
const LOOK = 300; // width in pixels of the small picture that finds the margins
const PAD = 0.02; // white kept on both sides, as a part of the page's width
let library = null;
let worker = null; // one for all statements, because starting it takes a while
let asPrinted = false; // the colours in dark mode, for all statements until the app is closed
/** Can be called early, while the statement is still on its way. */
export const load = () => (library ??= import(`${HOME}pdf.min.mjs`).then((lib) => {
  lib.GlobalWorkerOptions.workerSrc = `${HOME}pdf.worker.min.mjs`;
  worker = new lib.PDFWorker();
  return lib;
}, (err) => { library = null; throw err; }));

function bytesOf(base64) {
  const text = atob(base64);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes;
}

/** The printed part of a page as [left, right], both between 0 and 1. */
async function printed(page) {
  const viewport = page.getViewport({ scale: LOOK / page.getViewport({ scale: 1 }).width });
  const canvas = h('canvas', { width: LOOK, height: Math.ceil(viewport.height) });
  await page.render({ canvas, viewport }).promise;
  const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
  let left = LOOK;
  let right = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (Math.min(data[i], data[i + 1], data[i + 2]) > 240) continue;
    const x = (i / 4) % LOOK;
    if (x < left) left = x;
    if (x >= right) right = x + 1;
  }
  return left < right ? [Math.max(0, left / LOOK - PAD), Math.min(1, right / LOOK + PAD)] : [0.5, 0.5]; // an empty page needs no room
}

/**
 * Copies of the photos on a drawn page. Dark mode turns the page's colours around, which is right for text and drawings but makes
 * a photo unrecognisable, so an unchanged copy goes on top. A photo has many colours and hardly any white.
 */
function photos(canvas, places) {
  const found = [];
  const small = h('canvas', { width: 100, height: 100 });
  const look = small.getContext('2d', { willReadFrequently: true });
  look.imageSmoothingEnabled = false;
  for (let i = 0; i < places.length; i += 6) { // three corners of each picture, as parts of the page's size
    const [x0, y0, x1, y1, x2, y2] = places.subarray(i, i + 6);
    const [left, top] = [Math.max(0, Math.min(x0, x1, x2)), Math.max(0, Math.min(y0, y1, y2))];
    const [width, height] = [Math.min(1, Math.max(x0, x1, x2)) - left, Math.min(1, Math.max(y0, y1, y2)) - top];
    if (width < 0.05 || height < 0.03) continue;
    const from = [left * canvas.width, top * canvas.height, width * canvas.width, height * canvas.height].map(Math.round);
    look.drawImage(canvas, ...from, 0, 0, 100, 100);
    const { data } = look.getImageData(0, 0, 100, 100);
    const colours = new Set();
    let white = 0;
    for (let j = 0; j < data.length; j += 4) {
      const [r, g, b] = [data[j], data[j + 1], data[j + 2]];
      if (Math.min(r, g, b) > 235) white++;
      colours.add(((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4));
    }
    if (white > 2500 || colours.size < 60) continue;
    const copy = h('canvas', { class: 'pdf-photo', 'aria-hidden': 'true', width: from[2], height: from[3] });
    copy.getContext('2d').drawImage(canvas, ...from, 0, 0, from[2], from[3]);
    Object.assign(copy.style, { left: `${left * 100}%`, top: `${top * 100}%`, width: `${width * 100}%`, height: `${height * 100}%` });
    found.push(copy);
  }
  return found;
}

/** Returns {el, ready, pages, destroy}. `ready` settles when every page has its place, or the file cannot be read; then pages() gives the words and lines. */
export function pdfView(base64) {
  // Some statements talk about white cells or black disks, so the real colours are one click away.
  const colours = h('button', { type: 'button', class: 'small pdf-colours', onclick: () => { asPrinted = !asPrinted; paint(); } });
  const el = h('div', { class: 'pdf' }, h('p', { class: 'muted' }, 'Opening the PDF.'));
  const paint = () => { el.classList.toggle('as-printed', asPrinted); colours.textContent = asPrinted ? 'Dark pages' : 'Original colours'; };
  paint();
  let task = null;
  let file = null;
  let gone = false;
  let timer = 0;
  // The margins of an A4 page would make the words tiny in this column, so they are cut off. All pages get the cut of the first one,
  // to keep the words the same size; only a page that would lose something is shown wider.
  let cut = [0, 1];
  const pages = [];
  const near = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const p = pages.find((x) => x.box === e.target);
      p.near = e.isIntersecting;
      if (!p.near) free(p);
    }
    drawNear();
  }, { rootMargin: NEAR, scrollMargin: NEAR }); // the statement scrolls by itself, or with the whole page on a small screen
  const later = () => { clearTimeout(timer); timer = setTimeout(drawNear, 200); };
  const resize = new ResizeObserver(later);
  window.addEventListener('resize', later); // zooming can change the sharpness only

  function place(p, own) {
    p.cut = own[0] >= cut[0] && own[1] <= cut[1] ? cut : [Math.min(own[0], cut[0]), Math.max(own[1], cut[1])];
    p.box.style.aspectRatio = `${p.size.width * (p.cut[1] - p.cut[0])} / ${p.size.height}`;
  }

  const sharpness = () => Math.min(3, Math.max(2, window.devicePixelRatio || 1));
  const keyOf = (p) => `${p.box.clientWidth} ${sharpness()}`;
  const distance = (p) => { const { top, bottom } = p.box.getBoundingClientRect(); return Math.max(0, top - innerHeight / 2, innerHeight / 2 - bottom); };

  // One page after the other, first the one that is looked at.
  let busy = false;
  async function drawNear() {
    if (busy) return;
    busy = true;
    while (!gone) {
      const [p] = pages.filter((x) => x.near && x.box.clientWidth && x.drawn !== keyOf(x)).sort((a, b) => distance(a) - distance(b));
      if (!p) break;
      await draw(p);
    }
    busy = false;
  }

  async function draw(p) {
    const key = p.drawn = keyOf(p);
    const sharp = sharpness();
    const stale = () => gone || p.drawn !== key;
    try {
      if (!p.measured) {
        const own = await printed(p.page);
        p.measured = true;
        if (gone) return;
        if (own[0] === own[1]) { p.box.hidden = true; return; } // some files end with an empty page
        place(p, own);
      }
      if (stale()) return;
      const width = p.box.clientWidth;
      const scale = width / (p.size.width * (p.cut[1] - p.cut[0]));
      const left = p.cut[0] * p.size.width * scale;
      const viewport = p.page.getViewport({ scale, offsetX: -left });
      const canvas = h('canvas', { 'aria-hidden': 'true', width: Math.round(width * sharp), height: Math.round(viewport.height * sharp) });
      p.job = p.page.render({ canvas, viewport, transform: [sharp, 0, 0, sharp, 0, 0], recordImages: true });
      await p.job.promise;
      if (stale()) return;
      const drawn = [canvas, ...photos(canvas, p.job.imageCoordinates ?? p.page.imageCoordinates ?? [])];
      wipe(p);
      p.box.prepend(...p.canvases = drawn);
      if (p.scale === scale) return; // the words are still there
      p.scale = scale;
      const words = await wordsOf(p, viewport, scale, left);
      if (gone || p.scale !== scale) return;
      p.words?.remove();
      p.words = words;
      p.box.append(words);
    } catch {
      if (stale()) return;
      wipe(p);
      p.scale = 0;
      p.box.replaceChildren(h('p', { class: 'pdf-failed' }, 'This page could not be drawn. Open the problem on oj.uz to read it.'));
    }
  }

  // An invisible copy of the words on top of the picture, so that text can be selected, copied and read aloud.
  async function wordsOf(p, viewport, scale, left) {
    const { TextLayer } = await load();
    const words = h('div', { class: 'pdf-text' });
    words.style.setProperty('--total-scale-factor', scale);
    words.style.left = `${-left}px`;
    try { await new TextLayer({ textContentSource: p.page.streamTextContent(), container: words, viewport }).render(); } catch { words.replaceChildren(); }
    words.append(words.sheet = h('div', { class: 'pdf-rest' }));
    return words;
  }

  // The words are loose boxes, so with the mouse between two lines the browser would jump to the end of the page. While the mouse selects,
  // a sheet lies under the words, right next to where the selection ends (the way of pdf.js's own viewer).
  let last = null;
  function onSelection() {
    const picked = getSelection();
    const range = picked.rangeCount && !picked.isCollapsed ? picked.getRangeAt(0) : null;
    if (!range || !range.intersectsNode(el)) { last = null; return settle(); }
    const back = last && (range.compareBoundaryPoints(Range.END_TO_END, last) === 0 || range.compareBoundaryPoints(Range.START_TO_END, last) === 0);
    last = range.cloneRange();
    let at = back ? range.startContainer : range.endContainer;
    if (at.nodeType === Node.TEXT_NODE) at = at.parentNode;
    if (!back && range.endOffset === 0) at = at.previousElementSibling ?? at;
    const words = at.parentElement?.closest('.pdf-text');
    if (!words || !el.contains(words) || at.className === 'pdf-rest') return;
    settle(words);
    words.classList.add('selecting');
    words.sheet.style.userSelect = 'text';
    at.parentElement.insertBefore(words.sheet, back ? at : at.nextSibling);
  }
  function settle(but) {
    for (const { words } of pages) {
      if (!words || words === but || words.lastChild === words.sheet && !words.classList.contains('selecting')) continue;
      words.classList.remove('selecting');
      words.sheet.style.userSelect = '';
      words.append(words.sheet);
    }
  }
  const onRelease = () => { last = null; settle(); };
  document.addEventListener('selectionchange', onSelection);
  window.addEventListener('mouseup', onRelease);

  // Pictures of whole pages are big. The words stay, so that a selection over many pages is not lost.
  function free(p) {
    p.drawn = '';
    p.job?.cancel();
    wipe(p);
    p.page.cleanup();
  }
  function wipe(p) {
    for (const c of p.canvases) { c.remove(); c.width = 0; } // without the 0 the browser keeps the memory for a while
    p.canvases = [];
    p.box.querySelector('.pdf-failed')?.remove();
  }

  const ready = (async () => {
    const lib = await load();
    if (gone) return;
    task = lib.getDocument({ data: bytesOf(base64), worker, standardFontDataUrl: `${HOME}standard_fonts/`,
      cMapUrl: `${HOME}cmaps/`, // Japanese and Korean fonts; without these tables their letters are left out
      wasmUrl: `${HOME}wasm/`, enableXfa: false, isEvalSupported: false });
    file = await task.promise;
    for (let i = 1; i <= file.numPages && !gone; i++) {
      const page = await file.getPage(i);
      if (i === 1) {
        const own = await printed(page).catch(() => cut); // draw() tells about a page that cannot be drawn
        if (own[0] < own[1]) cut = own;
        el.replaceChildren(colours);
      }
      if (gone) return;
      const { width, height } = page.getViewport({ scale: 1 });
      const p = { page, size: { width, height }, box: h('div', { class: 'pdf-page', role: 'group', 'aria-label': `Page ${i} of ${file.numPages}` }),
        near: false, measured: i === 1, cut, drawn: '', scale: 0, job: null, canvases: [], words: null };
      place(p, cut);
      pages.push(p);
      el.append(p.box);
      near.observe(p.box);
      resize.observe(p.box);
    }
  })().catch((err) => { if (!gone) throw err; }); // leaving stops the work in the middle
  return {
    el, ready,
    pages: async () => readPages(file, (await load()).OPS),
    destroy() {
      gone = true;
      clearTimeout(timer);
      window.removeEventListener('resize', later);
      document.removeEventListener('selectionchange', onSelection);
      window.removeEventListener('mouseup', onRelease);
      near.disconnect(); resize.disconnect();
      for (const p of pages) p.job?.cancel();
      task?.destroy().catch(() => {});
    },
  };
}
