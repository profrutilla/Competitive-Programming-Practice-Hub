import katex from '/vendor/katex/katex.mjs';

// Splits text into plain parts and TeX parts. $$$$$$...$$$$$$ is display maths, $$$...$$$ is inline.
export function splitTex(text) {
  const parts = [];
  const re = /\$\$\$\$\$\$([\s\S]+?)\$\$\$\$\$\$|\$\$\$([\s\S]+?)\$\$\$/g;
  let at = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > at) parts.push({ text: text.slice(at, m.index) });
    parts.push(m[1] !== undefined ? { tex: m[1], display: true } : { tex: m[2], display: false });
    at = m.index + m[0].length;
  }
  if (at < text.length) parts.push({ text: text.slice(at) });
  return parts;
}

export function renderMath(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) {
    const n = walker.currentNode;
    if (n.data.includes('$$$') && !n.parentElement?.closest('pre, code')) nodes.push(n);
  }
  for (const node of nodes) {
    node.replaceWith(...keepTogether(splitTex(node.data).map((part) => {
      if (part.text !== undefined) return part.text;
      const el = document.createElement('span');
      if (part.display) el.className = 'math-display';
      try {
        katex.render(part.tex, el, { displayMode: part.display, throwOnError: true, trust: false, strict: 'ignore', maxSize: 40, maxExpand: 500 });
      } catch {
        el.className = 'tex-raw';
        el.textContent = part.tex; // readable even when KaTeX does not know a command
      }
      return el;
    })));
  }
}

// The browser would break a line between "N - 1" and the full stop after it, or between "(" and "N - 1", because each formula is a box for it.
// Long formulas stay as they are, since they must be able to break inside.
function keepTogether(parts) {
  const short = (part) => typeof part === 'object' && ['', 'math-tight'].includes(part.className) && part.textContent.length <= 60;
  for (const [i, part] of parts.entries()) {
    if (typeof part !== 'string') continue;
    const end = short(parts[i - 1] ?? '') ? /^(?:[.,;:!?)\]]+|-\w+[.,)]*)?/.exec(part)[0] : '';
    const start = short(parts[i + 1] ?? '') ? /[([]*$/.exec(part.slice(end.length))[0] : '';
    if (end) parts[i - 1].append(end);
    if (start) parts[i + 1].prepend(start);
    if (end) parts[i - 1].className = 'math-tight';
    if (start) parts[i + 1].className = 'math-tight';
    parts[i] = part.slice(end.length, part.length - start.length);
  }
  return parts;
}
