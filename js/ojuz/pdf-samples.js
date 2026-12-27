// Finds the examples in the text of a PDF statement. Pure: it gets the pieces of text and the ruled lines of each page, with their places.
// A wrong expected output would make a right program look wrong, so whatever is not clear gives no sample at all.

/** Raise it when the reader gets better: then the PDFs of kept statements are read again. */
export const READER = 1;

const near = (a, b, by) => Math.abs(a - b) <= by;
const median = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];

// ---- from pdf.js to pieces of text and ruled lines, all measured from the top left corner ----

/** One page. `text` = getTextContent(), `drawn` = getOperatorList() or null, `view` = page.view, `OPS` = the names of pdf.js for `drawn`. */
export function readPage(text, drawn, [left, bottom, right, top], OPS) {
  const items = [];
  for (const { str, transform: [a, b, , d, x, y], width, height, fontName } of text.items) {
    if (!str) continue;
    if (Math.abs(b) > 0.01 * Math.abs(a) || a < 0 || d < 0) { if (str.trim()) items.push({ turned: true, x: x - left, y: top - y, w: 0, size: 1, text: '', font: '' }); continue; }
    items.push({ text: str, x: x - left, y: top - y, w: width, size: d || height, font: fontName, mono: text.styles[fontName]?.fontFamily === 'monospace' });
  }
  return { width: right - left, height: top - bottom, items, rules: drawn ? rulesOf(drawn, OPS).map(([x0, y0, x1, y1]) => ({ x0: x0 - left, x1: x1 - left, y0: top - y1, y1: top - y0 })) : [] };
}

/** All pages of a file that pdf.js has opened. */
export async function readPages(file, OPS) {
  const pages = [];
  for (let i = 1; i <= file.numPages; i++) {
    const page = await file.getPage(i);
    pages.push(readPage(await page.getTextContent(), await page.getOperatorList(), page.view, OPS));
    page.cleanup(); // the list also brings the pictures; does nothing while the page is being drawn
  }
  return pages;
}

/** The straight horizontal and vertical lines of a page as [x0, y0, x1, y1]: strokes, and very thin filled boxes. */
function rulesOf({ fnArray, argsArray }, OPS) {
  const rules = [];
  let m = [1, 0, 0, 1, 0, 0];
  const stack = [];
  const times = (n, [a, b, c, d, e, f]) => [n[0] * a + n[2] * b, n[1] * a + n[3] * b, n[0] * c + n[2] * d, n[1] * c + n[3] * d, n[0] * e + n[2] * f + n[4], n[1] * e + n[3] * f + n[5]];
  const at = (x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  const add = ([x0, y0], [x1, y1]) => {
    const box = [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)];
    const [w, h] = [box[2] - box[0], box[3] - box[1]];
    if (Math.min(w, h) < 2 && Math.max(w, h) > 4) rules.push(box);
  };
  const stroked = [OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke];
  for (let i = 0; i < fnArray.length; i++) {
    const args = argsArray[i];
    switch (fnArray[i]) {
      case OPS.save: stack.push(m); break;
      case OPS.restore: m = stack.pop() ?? m; break;
      case OPS.transform: m = times(m, args); break;
      case OPS.paintFormXObjectBegin: stack.push(m); if (args[0]) m = times(m, args[0]); break;
      case OPS.paintFormXObjectEnd: m = stack.pop() ?? m; break;
      case OPS.constructPath: {
        const [paint, [path], box] = args;
        if (paint === OPS.endPath || !box) break;
        if (!stroked.includes(paint)) { add(at(box[0], box[1]), at(box[2], box[3])); break; }
        let start = null;
        let here = null;
        for (let j = 0; path && j < path.length;) { // 0 move, 1 line, 2 and 3 curves, 4 close
          const kind = path[j++];
          if (kind === 4) { if (here && start) add(here, start); here = start; continue; }
          j += [0, 0, 4, 2][kind];
          const to = at(path[j], path[j + 1]);
          j += 2;
          if (kind === 0) start = to; else if (kind === 1 && here) add(here, to);
          here = to;
        }
      }
    }
  }
  return rules;
}

// ---- words ----

const LIGATURES = { '\ufb00': 'ff', '\ufb01': 'fi', '\ufb02': 'fl', '\ufb03': 'ffi', '\ufb04': 'ffl' };
const plain = (text) => text.replace(/[\ufb00-\ufb04]/g, (c) => LIGATURES[c]).replace(/[\u2010-\u2015\u2212\uff0d]/g, '-').replace(/[\u2018\u2019]/g, "'")
  .replace(/[\u201c\u201d]/g, '"').replace(/[\u00a0\u2000-\u200a\u202f\u3000]/g, ' ').replace(/[\u200b\u00ad\ufeff]/g, '');

const IN = /^(and|whereas)?(forthe(following)?(sample|example)?input(data|file[\w.]*)?|(standard|std)?(sample|example)?(standard|std|test)?input(data|file|example|sample|format)?|(sample|example|test)(data)?in(put)?|stdin|[a-z0-9]\w*\.in)(for)?((sample|example|test)?(no\.?|#)?\d{1,2}[a-z]?)?(\(.*\))?[:.]?$/;
const OUT = /^((then?)?(a|the|one(ofthe)?|apossible)(possible)?(correct|valid|expected|possible)(results?|outputs?|answers?|solutions?)(file[\w.]*)?(is|are)?(asfollows)?|(standard|std)?(possible|expected|correct)?(sample|example)?(standard|std|test)?output(data|file|example|sample|format)?|(sample|example|test)(data)?out(put)?|stdout|[a-z0-9]\w*\.out)(for)?((sample|example|test)?(no\.?|#)?\d{1,2}[a-z]?)?(\(.*\))?[:.]?$/;
// Some statements of JOI 2015 are there only in Korean.
const IN_KOREAN = /^(예제|표준)?입력(예제)?\d*(\(.*\))?:?$/;
const OUT_KOREAN = /^(예제|표준)?출력(예제)?\d*(\(.*\))?:?$/;
const SIDE = /^((sample|example)?(comments?|explanations?|notes?|remarks?|description|illustration|picture|figure|image)(ofthesample|ofsample|forsample|forexample)?\d*)[:.]?$/;
const FORMAT = /format/;
const HEADING = /^(\d+(\.\d+)*\.?\s*)?(examples?|samples?|constraints?|limits?|limitations?|scoring|grading|subtasks?|notes?|remarks?|hints?|explanations?|comments?|task|input|output|details|restrictions|evaluation|interaction|implementation|assumptions|background|warning|test ?cases?|resource limits)\b[^=]{0,40}$/i;
const FILLER = new Set('the is are of a an in and to for this each that with can there we you from be it its on at by has have which if then not only one two first second third as so because since when any all example examples sample following figure picture shows'.split(' '));

/** A line of a sentence. Data can have words too, but not several of the small ones that hold a sentence together. */
function isProse(text) {
  if (/[\u1100-\u11ff\u3040-\u9fff\uac00-\ud7a3]{2}/.test(text)) return true;
  const words = text.match(/[A-Za-z']+/g) ?? [];
  const small = words.filter((w) => FILLER.has(w.toLowerCase())).length;
  return words.length >= 3 && (small >= 3 || (small >= 1 && words.length >= 4 && words.join('').length > text.replace(/\s/g, '').length * 0.6)) || (words.length >= 7 && small >= 1);
}

/** Pieces of one line, joined where only a space or nothing is between them. */
function cellsOf(items, room = 0.9) {
  const cells = [];
  for (const it of [...items].sort((a, b) => a.x - b.x)) {
    const last = cells.at(-1);
    if (last && it.x - last.x1 < room * it.size) {
      last.text += (it.x - last.x1 > 0.12 * it.size && !/\s$/.test(last.text) ? ' ' : '') + it.text;
      last.x1 = Math.max(last.x1, it.x + it.w);
      last.items.push(it);
    } else cells.push({ text: it.text, x0: it.x, x1: it.x + it.w, y: it.y, size: it.size, page: it.page, items: [it] });
  }
  return cells;
}

/** Groups pieces with nearly the same baseline, from top to bottom. */
function rowsOf(items) {
  const rows = [];
  for (const it of [...items].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const last = rows.at(-1);
    if (last && it.y - last.y < 0.4 * Math.max(it.size, last.size)) { last.items.push(it); if (it.size > last.size) { last.size = it.size; } } else rows.push({ y: it.y, size: it.size, page: it.page, items: [it] });
  }
  return rows;
}

/**
 * All pages below each other, without the running titles and page numbers. Numbers are never thrown away because they come twice
 * at the same height: the first line of an example can do that too.
 */
function flowOf(pages) {
  const list = pages.map((page) => rowsOf(page.items.filter((it) => !it.turned && it.text.trim())).map((row) => ({
    ...row, text: row.items.sort((a, b) => a.x - b.x).map((it) => it.text.trim()).join('') })));
  const same = (a, b) => near(a.y, b.y, 4) && a.text.replace(/\d+/g, '#') === b.text.replace(/\d+/g, '#');
  const title = (row, n) => /[^\W\d_]{3}/.test(row.text) && !/sample|example|input|output/i.test(row.text) && list.some((rows, m) => m !== n && rows.some((o) => same(o, row)));
  const number = (row, n) => (row.y < pages[n].height * 0.08 || row.y > pages[n].height * 0.9)
    && row.items.length <= 5 && Number(/^(?:page|-)?(\d+)(?:(?:of|\/|-)?\d*-?)$/i.exec(row.text)?.[1]) === n + 1;
  const flow = { items: [], rules: [] };
  let down = 0;
  pages.forEach((page, n) => {
    const rows = [...list[n]];
    const extra = (row) => title(row, n) || number(row, n) || /page ?\d+ ?(of|\/) ?\d+/i.test(row.text);
    while (rows.length && extra(rows[0])) rows.shift();
    while (rows.length && extra(rows.at(-1))) rows.pop();
    for (const it of rows.flatMap((row) => row.items)) {
      const y = it.y + down;
      // Bold letters are sometimes made by printing the same text twice.
      if (flow.items.some((o) => o.page === n && o.text === it.text && near(o.x, it.x, 0.7) && near(o.y, y, 0.7))) continue;
      flow.items.push({ ...it, text: plain(it.text), y, page: n });
    }
    for (const r of page.rules) flow.rules.push({ ...r, y0: r.y0 + down, y1: r.y1 + down });
    down += page.height;
  });
  return flow;
}

function labelOf(cell) {
  const text = cell.text.toLowerCase().replace(/\s/g, '').replace(/^(examples?|samples?)\d*[.:]/, '');
  if (!text || text.length > 60) return null;
  const kind = IN.test(text) || IN_KOREAN.test(text) ? 'in' : OUT.test(text) || OUT_KOREAN.test(text) ? 'out' : SIDE.test(text) ? 'side' : null;
  if (!kind || FORMAT.test(text)) return null;
  // A plain "Input" can be the heading of a chapter as well.
  const sure = /sample|example|data|result|answer|test|\d|\.(in|out)[:.]?$/.test(text);
  return { ...cell, kind, sure, number: /(\d+)[a-z]?(\(.*\))?[:.]?$/.exec(text.replace(/\.(in|out)[:.]?$/, ''))?.[1] ?? null };
}

/** "Input Output" with hardly any room between the two: the words one by one. */
function headingsIn(cell) {
  if (!/^((sample|example)?input\d*)((sample|example)?output\d*)(comments?|explanations?)?$/i.test(cell.text.replace(/\s/g, ''))) return [cell];
  const parts = [];
  for (const it of cell.items) {
    const last = parts.at(-1);
    if (last && !/put\s*\d*\s*$/i.test(last.text) || /^\s*\d+\s*$/.test(it.text)) { last.text += it.text; last.x1 = it.x + it.w; } else parts.push({ ...cell, text: it.text, x0: it.x, x1: it.x + it.w, items: [it] });
  }
  return parts;
}

const middle = (c) => (c.x0 + c.x1) / 2;
const middleOf = (it) => it.x + it.w / 2;
class Unclear extends Error {}

/** The text of a line of data. With letters of equal width the spaces are counted, because some inputs are drawings. */
function textOf(line, left) {
  const items = line.items.filter((it) => it.text.trim()).sort((a, b) => a.x - b.x);
  if (items.some((it) => it.size < 0.8 * line.size)) throw new Unclear('small letters');
  const mono = items.every((it) => it.mono);
  let out = '';
  let end = null;
  for (const it of items) {
    const wide = it.w / it.text.length;
    const gap = end === null ? 0 : it.x - end;
    if (end === null) out = mono && wide > 0 ? ' '.repeat(Math.max(0, Math.round((it.x - left) / wide))) : '';
    else if (gap < -0.3 * it.size) throw new Unclear('text on top of text');
    else if (mono && wide > 0) out += ' '.repeat(Math.max(gap > 0.12 * it.size ? 1 : 0, Math.round(gap / wide)));
    else if (gap > 0.12 * it.size) out += ' ';
    out += it.text;
    end = it.x + it.w;
  }
  return (mono ? out : out.replace(/ +/g, ' ')).trimEnd();
}

/** Walks down one column of data. `lines` = its rows; stops where the data ends, and says why. */
function walk(lines, stopsAt) {
  const got = [];
  const fonts = new Set();
  let ref = null;
  let pitch = Infinity;
  for (const line of lines) {
    const text = cellsOf(line.items).map((c) => c.text.trim()).join('  ');
    const mono = line.items.every((it) => it.mono);
    const last = got.at(-1);
    let why = null;
    if (labelOf({ text, x0: 0 })) why = 'label';
    else if (isProse(text)) why = 'words';
    else if (ref && !near(line.size, ref.size, (mono ? 0.25 : 0.15) * ref.size)) why = 'font';
    else if (ref && (ref.mono && !mono || /[A-Za-z]/.test(text) && line.items.every((it) => !fonts.has(it.font)))
      // A program that makes PDFs may use several fonts for the same data.
      && (/[a-z]{3}/.test(text) || line.y - last.y > 1.6 * line.size || !near(Math.min(...line.items.map((it) => it.x)), ref.x, 2))) why = 'font';
    else if ((!ref || !ref.mono) && HEADING.test(text)) why = 'heading';
    if (why) return { got, why, next: line };
    if (last) {
      why = stopsAt(last, line);
      if (why) return { got, why, next: line };
      if (line.page !== last.page) line.broken = true;
      else {
        const step = line.y - last.y;
        if (step > 1.8 * Math.min(pitch, 1.6 * line.size)) return { got, why: 'gap', next: line };
        pitch = Math.min(pitch, step);
      }
    }
    ref ??= { mono, size: line.size, x: Math.min(...line.items.map((it) => it.x)) };
    for (const it of line.items) fonts.add(it.font);
    got.push(line);
  }
  return { got, why: 'end', next: null };
}

const shareFont = (line, lines) => line.items.some((it) => lines.some((l) => l.items.some((o) => o.font === it.font && near(o.size, it.size, 0.5))));

/** Does this line, found right after the end of some data, look as if it still belonged to it? */
function goesOn(got, next) {
  return next && shareFont(next, got.slice(-1)) && near(Math.min(...next.items.map((it) => it.x)), Math.min(...got.flatMap((l) => l.items).map((it) => it.x)), 4);
}

/** Data again after something else, such as a title that only one page has: then the end that was found is not the end. */
function comesBack({ got, next }, lines) {
  const later = next ? lines.slice(lines.indexOf(next)) : [];
  return later.some((l) => goesOn(got, l) && !isProse(cellsOf(l.items).map((c) => c.text).join(' ')));
}

/** "2 or 3": a program that prints the other answer would look wrong. */
const another = ({ next }) => /^or\b/i.test(next ? cellsOf(next.items).map((c) => c.text.trim()).join(' ') : '');

function join(lines) {
  const starts = lines.map((l) => Math.min(...l.items.map((it) => it.x)));
  const left = Math.min(...starts);
  const mono = typed(lines);
  if (!mono && starts.some((x) => x > left + 4)) throw new Unclear('lines that do not start below each other');
  for (const l of lines) {
    const cells = cellsOf(l.items, 3);
    if (cells.length > 1 && !mono) throw new Unclear('a wide space in a line');
  }
  return lines.map((l) => textOf(l, left)).join('\n');
}

/** Without explanations and pictures to the right of the data, which have another font. */
function withoutAside(items) {
  const rows = rowsOf(items);
  if (!rows.length) return items;
  const { font } = rows.flatMap((row) => row.items).reduce((a, b) => (b.x < a.x - 1 ? b : a));
  const end = Math.max(...items.filter((it) => it.font === font).map((it) => it.x + it.w));
  const out = new Set(rows.flatMap((row) => cellsOf(row.items, 1.2)).filter((c) => c.x0 > end + 1.2 * c.size && c.items.every((it) => it.font !== font)).flatMap((c) => c.items));
  return items.filter((it) => !out.has(it));
}

const typed = (lines) => lines.every((l) => l.items.every((it) => it.mono));
const crosses = (rule, y, x0, x1) => rule.y1 - rule.y0 < 2.5 && rule.y0 > y[0] && rule.y1 < y[1] && rule.x0 < x1 && rule.x1 > x0;

/** "Input" and "Output" next to each other. One pair of headings can stand above several examples with lines between them. */
function sideBySide(flow, from, to, limits) {
  const { items, rules } = flow;
  const pool = items.filter((it) => it.y > from.y + 2 && it.y < limits.bottom && it.x > limits.left && it.x < limits.right);
  if (!pool.length) return [];
  const first = rowsOf(pool)[0];
  const top = Math.min(...pool.map((it) => it.y));
  // The border between the columns: a drawn line, or else where the output starts.
  const upright = rules.filter((r) => r.x1 - r.x0 < 2.5 && r.x0 > middle(from) && r.x1 < middle(to) + 2 && r.y0 < top && r.y1 > top - 0.5 * first.size);
  let border;
  if (upright.length) {
    border = Math.max(...upright.map((r) => r.x1));
    const low = Math.min(...upright.map((r) => r.x0));
    if (pool.some((it) => it.y < Math.max(...upright.map((r) => r.y1)) && it.x < border - 1 && it.x + it.w > low + 1)) throw new Unclear('text on the line between the columns');
  } else {
    const cells = cellsOf(first.items);
    const spaces = cells.slice(1).map((c, i) => ({ at: c.x0, wide: c.x0 - cells[i].x1, mid: (c.x0 + cells[i].x1) / 2 })).filter((s) => s.at > middle(from) && s.mid < middle(to));
    const best = spaces.sort((a, b) => b.wide - a.wide)[0];
    if (!best) throw new Unclear('one column only');
    if (spaces[1]?.wide > 0.6 * best.wide) throw new Unclear('which space is between the columns');
    border = best.at - 0.3 * first.size;
  }
  const inBox = (line) => !upright.length || rules.some((r) => r.x1 - r.x0 < 2.5 && near(r.x1, border, 4) && r.y0 < line.y && r.y1 > line.y - 0.6 * line.size);
  // What is printed across the border ends the examples.
  let bottom = limits.bottom;
  for (const row of rowsOf(pool)) {
    const cross = row.items.find((it) => it.x < border - 1 && it.x + it.w > border + 1);
    if (!inBox(row)) { bottom = row.y - 0.5; break; }
    if (!cross) continue;
    if (row.y === first.y) throw new Unclear('text across the columns');
    bottom = row.y - 0.5;
    break;
  }
  const columns = [(x) => x < border, (x) => x >= border].map((here) => pool.filter((it) => here(middleOf(it)) && it.y < bottom)).map((c) => rowsOf(withoutAside(c)));
  if (columns.some((c) => !c.length)) throw new Unclear('an empty column');
  const spans = columns.map((c) => [Math.min(...c.flatMap((l) => l.items).map((it) => it.x)), Math.max(...c.flatMap((l) => l.items).map((it) => it.x + it.w))]);
  // Lines from side to side divide the examples.
  const cuts = [...new Set(rules.filter((r) => crosses(r, [first.y, bottom + 40], ...spans[0])).filter((r) => rules.some((o) => near(o.y0, r.y0, 2) && crosses(o, [first.y, bottom + 40], ...spans[1]))).map((r) => r.y1))]
    .filter((y) => inBox({ y: y - 2, size: 1 }) && upright.length || columns.flat().some((l) => l.y < y && l.y > y - 3 * l.size)).sort((a, b) => a - b);
  if (!cuts.length) cuts.push(...gapsBetween(columns));
  const samples = [];
  let last = 0; // where the example before ended
  const bandOf = (line) => cuts.filter((c) => c < line.y - 0.3 * line.size).length;
  const count = Math.max(...columns.flat().map(bandOf)) + 1;
  for (let n = 0; n < count; n++) {
    const parts = columns.map((c) => c.filter((l) => bandOf(l) === n));
    if (parts.every((p) => !p.length)) continue;
    if (last && !upright.length && Math.min(...parts.flat().map((l) => l.y)) - last > 3 * first.size) break; // the foot of the page
    if (parts.some((p) => !p.length)) { if (n && parts.flat().some((l) => isProse(cellsOf(l.items).map((c) => c.text).join(' ')))) break; throw new Unclear('one side of the table is empty'); }
    const walked = parts.map((p) => walk(p, () => null));
    if (walked.some((w) => !w.got.length)) { if (n) break; throw new Unclear('this is not data'); }
    const ends = walked.map((w) => w.got.at(-1).y);
    if (another(walked[1])) throw new Unclear('several answers');
    if (walked.some((w) => w.got.some((l) => l.broken))) throw new Unclear('the table goes on on the next page');
    // An explanation can follow below. It ends both columns, so nothing of the example may stand next to it or under it.
    for (const [i, w] of walked.entries()) {
      if (!w.next) continue;
      const other = walked[1 - i];
      const over = other.next && other.why !== 'gap' && other.next.y > ends[i] && other.next.y < w.next.y; // a heading is in between
      if ((!over && goesOn(w.got, w.next)) || (w.next.y < Math.max(...ends) + 2 && shareFont(w.next, walked.flatMap((x) => x.got)))) throw new Unclear(`after the data: ${w.why}`);
    }
    last = Math.max(...ends);
    samples.push({ input: join(walked[0].got), output: join(walked[1].got), typed: walked.every((w) => typed(w.got)) });
    if (walked.some((w) => w.next)) break;
  }
  return samples;
}

/** Examples below each other with only some room between them. Both columns must start again after each such space. */
function gapsBetween(columns) {
  const rows = rowsOf(columns.flat().flatMap((l) => l.items)).filter((row, i, all) => row.page === all[0].page);
  const steps = rows.slice(1).map((row, i) => row.y - rows[i].y);
  const tight = Math.min(...steps);
  const both = (row) => columns.every((c) => c.some((l) => near(l.y, row.y, 1.5)));
  const wide = rows.slice(1).filter((row, i) => steps[i] > 1.6 * row.size && (steps[i] > 1.4 * tight || tight > 1.6 * row.size));
  const end = wide.findIndex((row) => !both(row) || steps[rows.indexOf(row) - 1] > 3 * row.size);
  if (end >= 0) wide.length = end;
  if (wide.length && tight > 1.6 * rows[0].size) throw new Unclear('one example or several');
  return wide.map((row) => row.y - 0.8 * row.size);
}

/** "Input", the data, "Output", the data. */
function stacked(flow, from, to, limits) {
  const inside = (it) => it.x > limits.left && it.x < limits.right;
  const part = (y0, y1) => rowsOf(withoutAside(flow.items.filter((it) => it.y > y0 + 2 && it.y < y1 && inside(it))));
  const ruled = (a, b) => (flow.rules.some((r) => crosses(r, [a.y, b.y - 0.5 * b.size], Math.min(...a.items.map((i) => i.x)), Math.max(...a.items.map((i) => i.x + i.w)))) ? 'line' : null);
  const above = part(from.y, to.y - 2);
  const a = walk(above, ruled);
  if (!a.got.length) return [];
  if (comesBack(a, above)) throw new Unclear('more of the input after something else');
  if (a.next && (a.why !== 'words' && a.why !== 'font' || goesOn(a.got, a.next))) throw new Unclear(`after the input: ${a.why}`);
  const under = part(to.y, limits.bottom);
  const b = walk(under, ruled);
  if (!b.got.length) return [];
  if (another(b)) throw new Unclear('several answers');
  // An explanation on the same page is a real end; pictures in the letters of the data can follow it.
  const over = b.next && b.next.page === b.got.at(-1).page && ['line', 'words'].includes(b.why);
  if (!over && comesBack(b, under)) throw new Unclear('more of the output after something else');
  if (b.next && !['label', 'heading', 'words'].includes(b.why) && goesOn(b.got, b.next)) throw new Unclear(`after the output: ${b.why}`);
  return [{ input: join(a.got), output: join(b.got), typed: typed(a.got) && typed(b.got) }];
}

function check({ input, output }) {
  for (const text of [input, output]) {
    if (!text.trim() || text.length > 20_000) throw new Unclear('empty');
    if (/[^\n\x20-\x7e]/.test(text)) throw new Unclear('signs that are not in data');
    if (/(^|\s)\.\.\.(\s|$)/.test(text) && !/^[.#\s]+$/.test(text)) throw new Unclear('left out parts');
    if (text.split('\n').some(isProse)) throw new Unclear('words');
  }
  // "N M" and "A_1 ... A_N" show how the input is built.
  if (!/\d/.test(input) && /(^|\s)[A-Z](\s|$)/.test(input)) throw new Unclear('a format');
}

/** `pages` come from readPage(). Returns {samples: [{input, output}], doubts: [reasons for what was left out]}. */
export function findSamples(pages) {
  const flow = flowOf(pages);
  const cells = rowsOf(flow.items).flatMap((row) => cellsOf(row.items));
  const labels = cells.flatMap(headingsIn).map(labelOf).filter(Boolean);
  const example = Math.min(...cells.filter((c) => /^(\d+(\.\d+)*\.?\s*)?(sample|example|입출력 ?예제|예제)/i.test(c.text.trim())).map((c) => c.y));
  const samples = [];
  const doubts = [];
  const used = new Set();
  for (const from of labels.filter((l) => l.kind === 'in')) {
    const row = labels.filter((l) => near(l.y, from.y, 0.6 * from.size) && l !== from).sort((a, b) => a.x0 - b.x0);
    const right = row.filter((l) => l.x0 > from.x1);
    const before = row.filter((l) => l.x1 < from.x0).at(-1);
    const left = before ? (before.kind === 'side' ? before.x1 : from.x0 - from.size) : -Infinity;
    const below = (edge, y) => Math.min(Infinity, ...labels.filter((l) => l.y > y + 2 && l.kind !== 'side' && l.x0 < edge && l.x1 > left).map((l) => l.y - 0.8 * l.size));
    try {
      let found;
      if (right[0]?.kind === 'out') {
        const to = right[0];
        const edge = edgeAfter(flow, to, right[1]);
        used.add(to);
        found = sideBySide(flow, from, to, { left, right: edge, bottom: below(edge, from.y) });
      } else {
        const edge = right[0] ? right[0].x0 - 0.5 * from.size : Infinity;
        const to = labels.filter((l) => l.kind === 'out' && l.y > from.y + 2 && l.x0 < edge && l.x1 > left && !used.has(l)).sort((a, b) => a.y - b.y)[0];
        if (!to || labels.some((l) => l.kind === 'in' && l.y > from.y + 2 && l.y < to.y - 2 && l.x0 < edge && l.x1 > left)) continue;
        if (labels.some((l) => l !== to && l.kind === 'in' && near(l.y, to.y, 2) && l.x0 < edge && l.x1 > left)) continue;
        used.add(to);
        found = stacked(flow, from, to, { left, right: edge, bottom: below(edge, to.y) });
      }
      // Without the word "example" anywhere it must at least look like something typed.
      const plainText = from.sure || from.y >= example - 2;
      for (const s of found) { if (!plainText && !s.typed) throw new Unclear('perhaps no example'); check(s); samples.push(s); }
    } catch (err) {
      if (!(err instanceof Unclear)) throw err;
      doubts.push(err.message);
    }
  }
  const seen = new Set();
  return { samples: samples.filter((s) => !seen.has(s.input) && seen.add(s.input)).map(({ input, output }) => ({ input: `${input}\n`, output: `${output}\n` })), doubts };
}

/** Where the output ends on the right: at a drawn line, or a little left of the next heading ("Explanation"). */
function edgeAfter(flow, out, next) {
  const lines = flow.rules.filter((r) => r.x1 - r.x0 < 2.5 && r.x0 > out.x1 && r.x0 < (next?.x0 ?? Infinity) && r.y1 > out.y + 0.5 * out.size && r.y0 < out.y + 1.5 * out.size).map((r) => r.x0);
  return Math.min(...lines, next ? next.x0 - 0.5 * next.size : Infinity);
}
