import { get, query } from './api.js';
import { app, syncNow } from './state.js';
import { ago, fill, h, ratingClass, ratingEl, select, store } from './dom.js';

const TABS = [['upsolve', 'Upsolve'], ['suggested', 'Suggested'], ['problems', 'All problems']];
// CSES and oj.uz can only be read by the browser extension. Tests set window.cfpCses to see them without one.
export const csesAvailable = () => location.protocol === 'chrome-extension:' || window.cfpCses === true;
const tabs = (current) => h('nav', { class: 'tabs', 'aria-label': 'Problem lists' },
  [...TABS, ...(csesAvailable() ? [['cses', 'CSES'], ['ojuz', 'oj.uz']] : [])].map(([id, label]) =>
    h('a', { href: `#/${id}`, 'aria-current': id === current ? 'page' : null }, label)));
const scrolls = new Map();
let seed = null;       // kept while the app is open, so going back shows the same suggestions
let suggestFilter = null;
export const resetSuggestFilter = () => { suggestFilter = null; }; // after the default range was changed
let tagList = null;

export function homeView(tab, params) {
  const summary = h('section', { class: 'summary', 'aria-label': 'Your progress' }, h('p', { class: 'muted' }, 'Loading'));
  const panel = tab === 'suggested' ? suggested() : tab === 'problems' ? allProblems(params) : upsolve();
  const place = `#/${tab}`;
  let started = false;
  let gone = false;

  const el = h('div', { class: 'home' },
    summary,
    tabs(tab),
    panel.el);

  const start = async () => {
    started = true;
    await panel.load();
    if (!gone) window.scrollTo(0, scrolls.get(place) || 0);
  };
  const clock = setInterval(() => { if (app.state) drawSummary(summary, app.state); }, 30000);
  return {
    el,
    mounted() { window.scrollTo(0, 0); if (app.error && !app.state) start(); },
    onState(state, changed) {
      drawSummary(summary, state);
      if (!started) start(); else if (changed) panel.load();
    },
    destroy() { gone = true; clearInterval(clock); scrolls.set(place, window.scrollY); panel.destroy?.(); },
  };
}

// The CSES and oj.uz tabs have their own summary and do not wait for Codeforces.
export function otherHomeView(tab, panel) {
  const place = `#/${tab}/${panel.place ?? ''}`; // each olympiad has its own list to scroll
  let gone = false;
  return {
    el: h('div', { class: 'home' }, panel.summary, tabs(tab), panel.el),
    async mounted() {
      window.scrollTo(0, 0);
      await panel.mounted();
      if (!gone) window.scrollTo(0, panel.fromTop ? 0 : scrolls.get(place) || 0);
    },
    onState: panel.onState,
    destroy() { gone = true; scrolls.set(place, window.scrollY); panel.destroy(); },
  };
}

function drawSummary(box, s) {
  const busy = s.sync.status === 'syncing';
  let sync;
  if (busy) sync = 'Syncing with Codeforces';
  else if (s.sync.status === 'error') {
    sync = `Sync failed: ${s.sync.error || 'Codeforces did not answer.'}${s.sync.lastSuccess ? ` Showing data from ${ago(s.sync.lastSuccess)}.` : ''}`;
  } else sync = s.sync.lastSuccess ? `Synced ${ago(s.sync.lastSuccess)}` : 'Not synced yet';
  const key = JSON.stringify([s.handle, s.user, s.stats, sync, busy]);
  if (box.dataset.key === key) return; // keeps focus on the button while nothing changes
  const hadFocus = box.contains(document.activeElement);
  box.dataset.key = key;
  const error = s.sync.status === 'error';
  const button = h('button', { type: 'button', class: 'small', disabled: busy, onclick: async () => {
    button.disabled = true;
    try { await syncNow(); } catch (e) { text.textContent = e.message; text.className = 'bad'; button.disabled = false; }
  } }, 'Sync now');
  const text = h('span', { class: error ? 'bad' : 'muted', role: 'status' }, sync);
  fill(box,
    h('div', { class: 'who' },
      h('h1', { class: s.user ? ratingClass(s.user.rating) : null }, s.handle || 'No handle set'),
      s.user && s.user.rating != null
        ? h('p', null, h('strong', { class: `rating ${ratingClass(s.user.rating)}` }, String(s.user.rating)),
          h('span', { class: 'muted' }, ` ${s.user.rank || ''}, highest ${s.user.maxRating}`))
        : h('p', { class: 'muted' }, s.handle ? (busy ? 'Rating not loaded yet' : 'No rating') : h('a', { href: '#/settings' }, 'Set your Codeforces handle'))),
    h('dl', { class: 'counts' }, [['To upsolve', s.stats.upsolve], ['Attempted, not solved', s.stats.attemptedUnsolved], ['Solved', s.stats.solved]]
      .map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, String(v))))),
    h('div', { class: 'sync' }, text, error && /not found/i.test(s.sync.error) && h('a', { href: '#/settings' }, 'Change handle'), button));
  if (hadFocus && !busy) button.focus();
}

// A list area that handles loading, empty, error and out-of-order answers.
function listArea() {
  const el = h('div', { class: 'list-area' }, h('p', { class: 'muted note' }, 'Loading'));
  let seq = 0;
  let shown = null;
  return {
    el,
    async load(url, draw) {
      const mine = ++seq;
      el.setAttribute('aria-busy', 'true');
      let data;
      try {
        data = await get(url);
      } catch (e) {
        if (mine !== seq) return;
        el.removeAttribute('aria-busy');
        shown = null;
        fill(el, h('div', { class: 'note' }, h('p', { class: 'bad' }, e.message),
          h('button', { type: 'button', onclick: () => this.load(url, draw) }, 'Try again')));
        return;
      }
      if (mine !== seq) return;
      el.removeAttribute('aria-busy');
      const key = JSON.stringify(data) + firstSync();
      if (key === shown) return;
      shown = key;
      const focused = el.contains(document.activeElement) ? document.activeElement.getAttribute('href') : null;
      fill(el, draw(data));
      if (focused) el.querySelector(`a[href="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
    },
  };
}

const firstSync = () => app.state?.sync.lastSuccess == null && app.state?.sync.status === 'syncing';
const empty = (text) => h('p', { class: 'muted note' }, firstSync()
  ? 'Loading your history from Codeforces. The first time takes a little while.' : text);

function problemList(problems, { reason = false } = {}) {
  return h('ul', { class: 'problems' }, problems.map((p) => {
    return h('li', { class: p.solved ? 'is-solved' : p.attempted ? 'is-tried' : null }, h('a', { href: `#/p/${p.id}` },
      ratingEl(p.rating),
      h('span', { class: 'pid' }, p.id),
      h('span', { class: 'pname' }, p.name, reason && p.reason ? h('span', { class: 'reason' }, p.reason) : null),
      h('span', { class: 'pstatus' }, p.solved ? 'Solved' : p.attempted ? 'Attempted' : ''),
      h('span', { class: 'psolved' }, p.solvedCount == null ? '' : `${p.solvedCount.toLocaleString()} solved it`)));
  }));
}

function upsolve() {
  const area = listArea();
  return {
    el: h('section', { 'aria-label': 'Upsolve' },
      h('p', { class: 'muted intro' }, 'Unsolved problems from your rated contests and other problems you attempted, easiest first.'), area.el),
    load: () => area.load('/api/upsolve', ({ problems }) => problems.length
      ? problemList(problems) : empty('Nothing to upsolve. Pick a problem from Suggested instead.')),
  };
}

function ratingInput(name, label, value) {
  return h('label', null, label, h('input', { type: 'number', name, min: 800, max: 3500, step: 100, inputmode: 'numeric', value: value ?? '' }));
}

function tagFilter(value) {
  const el = select({ name: 'tag' }, [['', 'Any tag'], ...(tagList || [])], value || '');
  if (!tagList) {
    get('/api/tags').then(({ tags }) => {
      if (tags.length) tagList = tags;
      const now = el.value;
      fill(el, [['', 'Any tag'], ...tags.map((t) => [t, t])].map(([v, l]) => h('option', { value: v }, l)));
      if (now && !tags.includes(now)) el.append(h('option', { value: now }, now));
      el.value = now;
    }).catch(() => {});
  }
  return h('label', null, 'Tag', el);
}

const readForm = (form) => Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, v.trim()]));

// Returns a sentence when the range cannot be used.
export function rangeProblem(min, max) {
  if (min !== '' && max !== '' && Number(min) > Number(max)) return 'The lowest rating is above the highest rating.';
  return '';
}

function filterForm(props, fields, onChange) {
  const warn = h('p', { class: 'bad', role: 'status', hidden: true });
  let timer = 0;
  const apply = () => {
    clearTimeout(timer);
    if (!form.reportValidity()) return;
    const f = readForm(form);
    const problem = rangeProblem(f.min, f.max);
    warn.textContent = problem;
    warn.hidden = !problem;
    if (!problem) onChange(f);
  };
  const form = h('form', { class: 'filters', novalidate: false, ...props,
    onsubmit: (e) => { e.preventDefault(); apply(); },
    oninput: (e) => { clearTimeout(timer); timer = setTimeout(apply, e.target.tagName === 'SELECT' ? 0 : 500); } }, fields);
  return { el: h('div', null, form, warn), form, stop: () => clearTimeout(timer) };
}

function suggested() {
  if (seed === null) {
    const d = new Date();
    seed = d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(); // the same list all day
  }
  const area = listArea();
  const target = h('p', { class: 'muted intro' }, ' ');
  const f = filterForm({ 'aria-label': 'Suggestion filters' }, [
    ratingInput('min', 'Rating from', suggestFilter?.min), ratingInput('max', 'Rating to', suggestFilter?.max), tagFilter(suggestFilter?.tag),
    h('button', { type: 'button', class: 'primary', onclick: () => { seed = Math.floor(Math.random() * 1e9); load(); } }, 'New suggestions'),
  ], (values) => { suggestFilter = values; load(); });
  const load = () => {
    if (!suggestFilter) { // the saved range is only known once the state has arrived
      const { minRating, maxRating } = app.state?.settings || {};
      f.form.elements.min.value = minRating ?? '';
      f.form.elements.max.value = maxRating ?? '';
      suggestFilter = readForm(f.form);
    }
    return area.load(`/api/suggest${query({ count: 10, ...suggestFilter, seed })}`, (data) => {
      target.textContent = `Unsolved problems rated ${data.target.min} to ${data.target.max}.`;
      return data.problems.length ? problemList(data.problems, { reason: true })
        : empty('No unsolved problem matches. Widen the rating range or choose another tag.');
    });
  };
  return { el: h('section', { 'aria-label': 'Suggested' }, f.el, target, area.el), load, destroy: f.stop };
}

function allProblems(params) {
  let filter = { q: '', min: '', max: '', tag: '', status: 'all' };
  for (const k of Object.keys(filter)) if (params.get(k)) filter[k] = params.get(k);
  let page = Math.max(1, Number(params.get('page')) || 1);
  const area = listArea();
  const f = filterForm({ role: 'search', 'aria-label': 'Problem filters' }, [
    h('label', { class: 'grow' }, 'Search', h('input', { type: 'search', name: 'q', placeholder: 'Name or number, like 1519B', value: filter.q, autocomplete: 'off' })),
    ratingInput('min', 'Rating from', filter.min), ratingInput('max', 'Rating to', filter.max), tagFilter(filter.tag),
    h('label', null, 'Show', select({ name: 'status' },
      [['all', 'All'], ['unsolved', 'Unsolved'], ['attempted', 'Attempted'], ['solved', 'Solved']], filter.status)),
  ], (values) => { filter = values; page = 1; load(); });

  const go = (p) => { page = p; load().then(() => { window.scrollTo(0, 0); area.el.querySelector('a')?.focus({ preventScroll: true }); }); };
  const load = () => {
    const shown = query({ ...filter, status: filter.status === 'all' ? '' : filter.status, page: page > 1 ? page : '' });
    history.replaceState(null, '', `#/problems${shown}`); // so that Back returns to the same results
    return area.load(`/api/problems${query({ ...filter, page })}`, (data) => {
      if (!data.problems.length) return empty('No problem matches these filters.');
      return [
        h('p', { class: 'muted intro' }, `${data.total.toLocaleString()} ${data.total === 1 ? 'problem' : 'problems'}`),
        problemList(data.problems),
        data.pages > 1 && h('nav', { class: 'pager', 'aria-label': 'Pages' },
          h('button', { type: 'button', disabled: data.page <= 1, onclick: () => go(data.page - 1) }, 'Previous'),
          h('span', null, `Page ${data.page} of ${data.pages}`),
          h('button', { type: 'button', disabled: data.page >= data.pages, onclick: () => go(data.page + 1) }, 'Next')),
      ];
    });
  };
  return { el: h('section', { 'aria-label': 'All problems' }, f.el, area.el), load, destroy: f.stop };
}
