// Problem statements come from another website, and this page can run code on the PC.
// The HTML is parsed into an inert document, then rebuilt node by node from an allowlist.
// Nothing is ever serialised back to a string, so there is no second parse to exploit.

const TAGS = new Set(('p div span br hr b strong i em u s del ins sub sup small big tt code pre kbd samp var q blockquote center ' +
  'ul ol li dl dt dd h1 h2 h3 h4 h5 h6 table caption colgroup col thead tbody tfoot tr td th img a figure figcaption').split(' '));
// Removed together with everything inside. Any other unknown tag is replaced by its contents.
const DROP = new Set(('script style template iframe frame frameset object embed applet noscript noembed noframes svg math ' +
  'textarea select button input form title head link meta base xmp plaintext audio video source canvas dialog portal').split(' '));
const CLASSES = new Set(('input-specification output-specification note section-title property-title tex-span lstlisting bordertable ' +
  'epigraph epigraph-text epigraph-source tex-tabular tex-graphics tex-font-style-tt tex-font-style-bf tex-font-style-it ' +
  'tex-font-style-sl tex-font-style-sf tex-font-style-sc tex-font-style-rm tex-font-style-underline tex-font-style-striked').split(' '));
const NUMERIC = {
  img: ['width', 'height'], td: ['colspan', 'rowspan'], th: ['colspan', 'rowspan'], col: ['span'], colgroup: ['span'], ol: ['start'],
};
const MAX_DEPTH = 200;
const IMAGE_HOSTS = new Set(['codeforces.com', 'espresso.codeforces.com', 'cdn-mirror.codeforces.com', 'cses.fi', 'oj.uz', 'static.oj.uz']);

// An absolute http(s) URL, or null.
export function safeUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  let url;
  try { url = new URL(value, 'https://codeforces.com/'); } catch { return null; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  return url.href;
}

export function statementImage(value) {
  const href = safeUrl(value);
  if (!href) return null;
  const url = new URL(href);
  if (!IMAGE_HOSTS.has(url.host)) return { href, src: null };
  url.protocol = 'https:';
  return { href, src: url.href };
}

export function sanitize(html) {
  const parsed = new DOMParser().parseFromString(String(html ?? ''), 'text/html');
  const out = document.createDocumentFragment();
  copyChildren(parsed.body, out, 0);
  out.normalize();
  return out;
}

function copyChildren(from, to, depth) {
  if (depth > MAX_DEPTH) return;
  for (const node of from.childNodes) {
    if (node.nodeType === 3) to.append(document.createTextNode(node.data));
    else if (node.nodeType === 1) copyElement(node, to, depth);
  }
}

function copyElement(node, to, depth) {
  const tag = node.localName;
  if (DROP.has(tag) || node.namespaceURI !== 'http://www.w3.org/1999/xhtml') return;
  if (!TAGS.has(tag)) return copyChildren(node, to, depth + 1);
  const el = document.createElement(tag);
  const classes = [...node.classList].filter((c) => CLASSES.has(c));
  if (classes.length) el.className = classes.join(' ');
  for (const name of NUMERIC[tag] || []) {
    const v = node.getAttribute(name);
    if (v && /^\d{1,4}$/.test(v)) el.setAttribute(name, v);
  }
  if (tag === 'img') {
    const image = statementImage(node.getAttribute('src'));
    if (!image) return;
    if (!image.src) {
      const link = document.createElement('a');
      link.href = image.href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = 'Open external statement image';
      to.append(link);
      return;
    }
    el.setAttribute('referrerpolicy', 'no-referrer');
    el.setAttribute('alt', node.getAttribute('alt') || 'Image from the statement');
    el.setAttribute('src', image.src);
  }
  if (tag === 'a') {
    const href = safeUrl(node.getAttribute('href'));
    if (href) {
      el.setAttribute('href', href);
      el.setAttribute('target', '_blank');
      el.setAttribute('rel', 'noopener noreferrer');
    }
  }
  copyChildren(node, el, depth + 1);
  to.append(el);
}
