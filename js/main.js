import { app, onState, refreshState } from './state.js';
import { h } from './dom.js';
import { csesAvailable, homeView, otherHomeView } from './home.js';
import { settingsView } from './settings.js';
import { welcomeView } from './welcome.js';
import { parseProblemKey } from '../core/cf.js';

const main = document.getElementById('main');
const offline = document.getElementById('offline');
let view = null;
let turn = 0;
let asking = false; // the home screen is showing the question for a handle

// The tabs that have nothing to do with Codeforces.
const OTHERS = {
  cses: { title: 'CSES', home: async (params) => (await import('./cses/home.js')).csesView(params), judge: async (key) => (await import('./cses/judge.js')).csesJudge(key) },
  ojuz: { title: 'oj.uz', home: async (params) => (await import('./ojuz/home.js')).ojuzView(params), judge: async (key) => (await import('./ojuz/judge.js')).ojuzJudge(key) },
};

function parse() {
  const [path, qs] = location.hash.replace(/^#\/?/, '').split('?');
  const parts = path.split('/');
  const problem = parts[0] === 'p' && parseProblemKey(parts[1] || '');
  if (problem) return { name: 'problem', id: problem };
  if (parts[0] === 'settings') return { name: 'settings' };
  if (parts[0] === 'cses' && csesAvailable()) {
    if (/^[1-9]\d{0,7}$/.test(parts[1] || '')) return { name: 'problem', id: `CSES-${Number(parts[1])}`, from: 'cses', key: Number(parts[1]) };
    return { name: 'home', tab: 'cses', params: new URLSearchParams(qs) };
  }
  if (parts[0] === 'ojuz' && csesAvailable()) {
    if (/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(parts[1] || '')) return { name: 'problem', id: `OJUZ-${parts[1]}`, from: 'ojuz', key: parts[1] };
    return { name: 'home', tab: 'ojuz', params: new URLSearchParams(qs) };
  }
  const tab = ['suggested', 'problems'].includes(parts[0]) ? parts[0] : 'upsolve';
  return { name: 'home', tab, params: new URLSearchParams(qs) };
}

const needsHandle = () => Boolean(app.state && !app.state.handle) && !OTHERS[parse().tab];

function loadFailed(what) {
  main.replaceChildren(h('div', { class: 'pad' }, h('p', { class: 'bad' }, `${what} could not be loaded. Check that the app is still running, then reload the page.`),
    h('button', { type: 'button', onclick: () => location.reload() }, 'Reload page')));
}

async function route() {
  const mine = ++turn;
  const r = parse();
  view?.destroy?.();
  view = null;
  document.body.dataset.view = r.name;
  for (const a of document.querySelectorAll('[data-nav]')) {
    if (a.dataset.nav === r.name) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  document.querySelector('[data-nav=home]').setAttribute('href', r.from ? `#/${r.from}` : '#/upsolve'); // back to the list it came from
  let next;
  if (r.name === 'problem') {
    document.title = `${r.id} - CF Practice`;
    main.replaceChildren(h('p', { class: 'pad muted' }, 'Loading'));
    let mod;
    let judge;
    try { // the editor is only loaded when needed
      mod = await import('./problem.js');
      if (r.from) judge = await OTHERS[r.from].judge(r.key);
    } catch { mod = null; } // handled below
    if (mine !== turn) return;
    if (!mod) return loadFailed('The editor');
    next = judge ? mod.problemView(r.id, judge) : mod.problemView(r.id);
  } else if (r.name === 'settings') {
    document.title = 'Settings - CF Practice';
    next = settingsView();
  } else if (OTHERS[r.tab]) {
    const { title, home } = OTHERS[r.tab];
    document.title = `${title} - CF Practice`;
    asking = false;
    let panel;
    try { panel = await home(r.params); } catch { /* handled below */ }
    if (mine !== turn) return;
    if (!panel) return loadFailed(`The ${title} list`);
    next = otherHomeView(r.tab, panel);
  } else {
    document.title = 'CF Practice';
    asking = needsHandle();
    next = asking ? welcomeView() : homeView(r.tab, r.params);
    if (asking && csesAvailable()) next.el.append(h('p', { class: 'muted aside' }, 'CSES and oj.uz need no handle. ', h('a', { href: '#/cses' }, 'Go to the CSES tasks'), ' or ', h('a', { href: '#/ojuz' }, 'the olympiad problems')));
  }
  view = next;
  main.replaceChildren(view.el);
  view.mounted?.();
  if (app.state) view.onState?.(app.state, false);
}

onState((state, changed) => {
  offline.hidden = !app.error;
  offline.textContent = app.error || '';
  if (state && document.body.dataset.view === 'home' && asking !== needsHandle()) return route();
  if (state) view?.onState?.(state, changed);
});
window.addEventListener('hashchange', () => { route(); main.focus({ preventScroll: true }); });
route();
refreshState();
