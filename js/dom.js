// Small DOM helpers. Children are always inserted as nodes or text, never as HTML.
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  add(el, children);
  return el;
}

function add(el, children) {
  for (const c of children) {
    if (Array.isArray(c)) add(el, c);
    else if (c != null && c !== false) el.append(c);
  }
}

export function fill(el, ...children) {
  el.replaceChildren();
  add(el, children);
  return el;
}

export function select(props, options, value) {
  const list = options.map((o) => (Array.isArray(o) ? o : [o, o]));
  if (value != null && !list.some(([v]) => v === value)) list.push([value, value]);
  const el = h('select', props, list.map(([v, label]) => h('option', { value: v }, label)));
  if (value != null) el.value = value;
  return el;
}

export function ratingClass(r) {
  if (r == null) return 'r-none';
  if (r < 1200) return 'r-gray';
  if (r < 1400) return 'r-green';
  if (r < 1600) return 'r-cyan';
  if (r < 1900) return 'r-blue';
  if (r < 2100) return 'r-violet';
  if (r < 2400) return 'r-orange';
  return 'r-red';
}

export function ratingEl(r) {
  return h('span', { class: `rating ${ratingClass(r)}` }, r == null ? 'Unrated' : String(r));
}

export function ago(ms, now = Date.now()) {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return 'less than a minute ago';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ago`;
  const hr = Math.floor(m / 60);
  if (hr < 24) return `${hr} h ago`;
  return new Date(ms).toLocaleDateString();
}

export function copyButton(getText, label = 'Copy') {
  const b = h('button', { type: 'button', class: 'small', onclick: async () => {
    let ok = true;
    try { await navigator.clipboard.writeText(getText()); } catch { ok = false; }
    b.textContent = ok ? 'Copied' : 'Copy failed';
    setTimeout(() => { b.textContent = label; }, 1500);
  } }, label);
  return b;
}

// localStorage that never throws. set() reports whether the value was kept.
export const store = {
  get(key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } },
  remove(key) { try { localStorage.removeItem(key); } catch { /* nothing to remove */ } },
};

export const handleInput = (value) => h('input', {
  name: 'handle', required: true, pattern: '\\s*[A-Za-z0-9_.\\-]{3,24}\\s*', title: '3 to 24 letters, digits, dots, dashes or underscores',
  autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', value,
});
