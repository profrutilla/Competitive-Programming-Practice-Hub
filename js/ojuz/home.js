// The oj.uz tab: the problems of one olympiad at a time, coloured by the points the person has.
import { query } from '../api.js';
import { ago, fill, h, select, store } from '../dom.js';
import { onSubmission } from '../submit.js';
import { loadProfile, loadRound, loadRounds } from './client.js';
import { keepList, noteAccount, readList, shownList } from './lists.js';
import { OLYMPIADS, olympiadOf } from './olympiads.js';
import { suggestProblems } from './suggest.js';
import { updateList } from './update.js';

const LOGIN = 'https://oj.uz/login';
const PAUSE = 3 * 60_000; // between updates that nobody asked for
const FOCUS_PAUSE = 5000; // the same while there are no marks to show, when the person comes back
const LAST = 'cfp:ojuz-olympiad'; // the one that was open last
const ROW = { solved: 'is-solved', partial: 'is-partial', tried: 'is-tried' };

// Kept while the app is open, so going back to the tab shows the list at once.
const caches = new Map(OLYMPIADS.map((o) => [o.id, { list: null, error: '', warning: '', resume: new Map(), tried: 0, loading: null, progress: '' }]));
let signingIn = false;
let redraw = null; // draws the tab that is on screen, if any
let seed = null;
let picked = null; // the olympiad whose link was just used

/** The address in "Open https://oj.uz in a tab" can be clicked. */
const linked = (text) => text.split(/(https:\/\/oj\.uz)(?![\w./])/).map((part, i) => (i % 2 ? h('a', { href: part, target: '_blank', rel: 'noopener' }, part) : part));

// Of several updates the one of the olympiad that was opened last goes on; the others wait with their next page until it is done.
let front = null;
let waiting = [];
const wake = () => { for (const go of waiting.splice(0)) go(); };
const inTurn = (cache, read) => async (what) => {
  while (front !== cache && front?.loading) await new Promise((go) => { waiting.push(go); });
  return read(what);
};

/** `everything`: the person asked for it, so more pages may be read. */
function refresh(olympiad, { everything = false } = {}) {
  const cache = caches.get(olympiad.id);
  if (cache.loading) return;
  const say = (text) => { cache.progress = text; redraw?.(); };
  const latest = () => readList(olympiad.id).catch(() => null);
  cache.tried = Date.now();
  cache.progress = '';
  const client = { loadProfile: inTurn(cache, loadProfile), loadRound: inTurn(cache, loadRound), loadRounds: inTurn(cache, loadRounds) };
  const onAccount = (account) => { if (noteAccount(account)) redraw?.(); }; // marks of somebody else go at once
  cache.loading = updateList(client, olympiad, { old: cache.list, everything, latest, resume: cache.resume, say, onAccount }).then(({ list, warning }) => {
    cache.list = list;
    cache.error = '';
    cache.warning = warning;
    if (list.account !== null) signingIn = false;
    keepList(olympiad.id, list).catch(() => {}); // only a copy: the list on screen is still right
  }, (e) => { cache.error = e.message || 'oj.uz could not be read.'; }).finally(() => { cache.loading = null; wake(); redraw?.(); });
  redraw?.();
}

// `summary` goes above the tabs, `el` below them.
export function ojuzView(params = new URLSearchParams()) {
  if (seed === null) {
    const d = new Date();
    seed = d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(); // the same suggestions all day
  }
  const olympiad = olympiadOf(params.get('olympiad')) ?? olympiadOf(store.get(LAST)) ?? OLYMPIADS[0];
  const fromTop = picked === olympiad.id; // Back returns to the old place in the list, a click on the olympiad does not
  picked = null;
  const cache = caches.get(olympiad.id);
  const filter = { olympiad: olympiad.id, q: params.get('q') || '', year: params.get('year') || '', status: params.get('status') || 'all' };
  const shown = new Map();
  let timer = 0;
  let gone = false;

  const summary = h('section', { class: 'summary', 'aria-label': `Your ${olympiad.short} progress` });
  const picker = h('nav', { class: 'olympiads', 'aria-label': 'Olympiads' }, OLYMPIADS.map((o) => h('a', {
    href: `#/ojuz?olympiad=${o.id}`, title: o.name, 'aria-current': o === olympiad ? 'page' : null,
    onclick: (e) => { if (!(e.ctrlKey || e.metaKey || e.shiftKey) && e.currentTarget.hash !== location.hash) picked = o.id; } }, o.short)));
  const next = h('div', { class: 'cses-next' });
  const list = h('div', { class: 'cses-list' });
  const years = select({ name: 'year' }, [['', 'All years']], '');
  const status = h('label', null, 'Show', select({ name: 'status' },
    [['all', 'All'], ['unsolved', 'Not solved'], ['partial', 'Partial score'], ['tried', 'Tried, 0 points'], ['solved', 'Solved'], ['none', 'Not tried']], filter.status));
  const form = h('form', { class: 'filters cses-filters', role: 'search', 'aria-label': `${olympiad.short} filters`,
    onsubmit: (e) => e.preventDefault(),
    oninput: () => {
      for (const [k, v] of new FormData(form)) filter[k] = v.trim();
      keepAddress();
      drawTasks();
    } },
  h('label', { class: 'grow' }, 'Search', h('input', { type: 'search', name: 'q', placeholder: 'Problem name', value: filter.q, autocomplete: 'off' })),
  h('label', null, 'Year', years), status);
  const legend = h('p', { class: 'legend intro' }, h('span', { class: 'is-solved' }, 'Full score'), h('span', { class: 'is-partial' }, 'Partial score'),
    h('span', { class: 'is-tried' }, 'Tried, 0 points'), h('span', null, 'Not tried'));
  const body = h('div', { hidden: true }, next, form, legend, list);
  const note = h('div', { class: 'note' });

  // So that Back returns to the same olympiad and results.
  const keepAddress = () => history.replaceState(null, '', `#/ojuz${query({ ...filter, status: filter.status === 'all' ? '' : filter.status })}`);

  // Redraws a box only when its data changed, and keeps the keyboard focus on the same link or button.
  function put(box, data, make) {
    const key = JSON.stringify(data);
    if (shown.get(box) === key) return;
    shown.set(box, key);
    const now = document.activeElement;
    const focus = box.contains(now) ? now.getAttribute('href') || now.dataset.id : null;
    fill(box, make());
    if (focus) [...box.querySelectorAll('a, button')].find((x) => (x.getAttribute('href') || x.dataset.id) === focus)?.focus({ preventScroll: true });
  }

  function drawSummary() {
    const data = shownList(cache.list);
    const busy = Boolean(cache.loading);
    const signedIn = data != null && data.account !== null;
    const count = (s) => data.tasks.filter((t) => t.status === s).length;
    const counts = !data ? [] : signedIn && !data.unread
      ? [['Solved', `${count('solved')} of ${data.tasks.length}`], ['Partial score', count('partial')], ['Tried, 0 points', count('tried')]]
      : [['Problems', data.tasks.length]];
    const error = !busy && cache.error;
    const warning = !busy && !error && data && cache.warning;
    let text = data && `Updated ${ago(data.fetchedAt)}${warning ? `, but ${warning}` : ''}`; // before the first list, the note below the tabs says it all
    if (busy) text = cache.progress || 'Updating from oj.uz';
    else if (error && data) text = `Update failed: ${error} Showing data from ${ago(data.fetchedAt)}.`;
    put(summary, [data?.account, counts, text, busy], () => [
      h('div', { class: 'who' },
        h('h1', null, signedIn && data.account ? data.account : `${olympiad.short} problems`),
        signedIn ? h('p', { class: 'muted' }, `${olympiad.short} on oj.uz`) // the numbers next to it are of this olympiad only
          : data && h('p', { class: 'muted' }, 'Not signed in. ',
            h('a', { href: LOGIN, target: '_blank', rel: 'noopener', onclick: () => { signingIn = true; } }, 'Sign in to oj.uz'),
            ' to submit and to see your scores.')),
      counts.length > 0 && h('dl', { class: 'counts' }, counts.map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, String(v))))),
      data && h('div', { class: 'sync' }, h('span', { class: (error && data) || warning ? 'bad' : 'muted', role: 'status' }, text && linked(text)),
        // Not `disabled`, which would drop the keyboard focus. refresh() ignores a press while it is busy.
        h('button', { type: 'button', class: 'small', 'data-id': 'update', 'aria-disabled': busy ? 'true' : null, onclick: () => refresh(olympiad, { everything: true }) }, 'Update'))]);
  }

  const points = (t) => (t.status === 'solved' ? 'Solved' : t.status === 'none' || t.reason ? '' : `${t.score} / ${t.max}`);
  const roundName = (t) => cache.list.rounds.find((r) => r.id === t.round)?.name ?? '';
  const rows = (tasks) => h('ul', { class: 'problems ojuz' }, tasks.map((t) => h('li', { class: ROW[t.status] ?? null }, h('a', { href: `#/ojuz/${t.alias}` },
    h('span', { class: 'pname' }, t.name, t.reason && h('span', { class: 'reason' }, t.reason)),
    h('span', { class: 'plabels' }, t.reason ? roundName(t) : t.labels.filter((l) => !/^batch$/i.test(l)).join(', ')),
    h('span', { class: 'pstatus' }, points(t)),
    h('span', { class: 'psolved' }, /^(Solved by|Nobody)/.test(t.reason) ? '' : `${t.solvedBy.toLocaleString('en-US')} solved it`)))));

  function drawNext() {
    const tasks = suggestProblems(shownList(cache.list), { count: 5, seed });
    put(next, tasks, () => [
      h('div', { class: 'section-head' }, h('h2', null, 'Suggested next'),
        tasks.length > 0 && h('button', { type: 'button', class: 'small', 'data-id': 'more', onclick: () => { seed = Math.floor(Math.random() * 1e9); drawNext(); } }, 'New suggestions')),
      tasks.length ? rows(tasks) : h('p', { class: 'muted' }, 'Nothing left to suggest.')]);
  }

  function drawTasks() {
    const data = shownList(cache.list);
    const marks = data.account !== null && !data.unread;
    const q = filter.q.toLowerCase();
    const wanted = !marks ? 'all' : filter.status; // without marks nobody knows what is solved
    const found = data.tasks.filter((t) => (!q || t.name.toLowerCase().includes(q)) && (!filter.year || t.year === Number(filter.year))
      && (wanted === 'all' || (wanted === 'unsolved' ? t.status !== 'solved' : t.status === wanted)));
    next.hidden = Boolean(q || filter.year || wanted !== 'all'); // the results take the place of the suggestions
    put(list, [found, marks], () => found.length === 0
      ? h('p', { class: 'muted note' }, 'No problem matches these filters.')
      : [h('p', { class: 'muted intro', role: 'status' }, `${found.length} ${found.length === 1 ? 'problem' : 'problems'}`),
        data.rounds.map(({ id, name }) => {
          const mine = found.filter((t) => t.round === id);
          if (!mine.length) return null;
          const all = data.tasks.filter((t) => t.round === id);
          const days = [...new Set(mine.map((t) => t.day))];
          return h('section', { 'aria-label': name },
            h('div', { class: 'section-head' }, h('h2', null, name), h('span', { class: 'muted' }, marks
              ? `${all.filter((t) => t.status === 'solved').length} of ${all.length} solved` : `${mine.length} ${mine.length === 1 ? 'problem' : 'problems'}`)),
            days.map((day) => [day && h('h3', { class: 'day' }, day), rows(mine.filter((t) => t.day === day))]));
        })]);
  }

  function draw() {
    drawSummary();
    const { error, loading } = cache;
    const data = shownList(cache.list);
    body.hidden = !data;
    note.hidden = Boolean(data);
    if (!data) {
      put(note, [error, Boolean(loading), cache.progress], () => [
        error && !loading ? h('p', { class: 'bad', role: 'alert' }, linked(error)) : h('p', { class: 'muted', role: 'status' }, cache.progress ? `Loading the ${olympiad.short} problems for the first time. ${cache.progress}.` : `Loading the ${olympiad.short} problems`),
        // Stays while it loads, so that the keyboard focus is not lost.
        error && h('button', { type: 'button', 'data-id': 'retry', 'aria-disabled': loading ? 'true' : null, onclick: () => refresh(olympiad, { everything: true }) }, 'Try again')]);
      return;
    }
    status.hidden = legend.hidden = data.account === null || Boolean(data.unread);
    const known = [...new Set(data.tasks.map((t) => t.year))];
    put(years, known, () => [['', 'All years'], ...known.map((y) => [String(y), String(y)])].map(([v, l]) => h('option', { value: v }, l)));
    if (filter.year && !known.includes(Number(filter.year))) filter.year = '';
    years.value = filter.year;
    drawNext();
    drawTasks();
  }

  // Updates now, or when the pause has passed since the last time.
  function auto() {
    clearTimeout(timer);
    const data = shownList(cache.list);
    const fresh = data && !data.unread;
    const pause = fresh && data.account !== null ? PAUSE : FOCUS_PAUSE;
    const wait = Math.min(pause, pause - (Date.now() - Math.max(cache.tried, fresh ? data.fetchedAt : 0)));
    if (wait <= 0 || (signingIn && cache.list?.account === null)) refresh(olympiad);
    else timer = setTimeout(() => { if (!document.hidden) auto(); }, wait);
  }
  // Coming back to the window or to this tab may mean coming back from the sign-in page, however it was opened.
  // Another tab of the app may have stored a newer list.
  const onReturn = async () => {
    await readKept();
    if (!gone) auto();
  };

  async function readKept() {
    try {
      const kept = await readList(olympiad.id);
      if (kept && kept.fetchedAt > (cache.list?.fetchedAt || 0)) cache.error = cache.warning = ''; // about an older update
      if (kept && kept.fetchedAt >= (cache.list?.fetchedAt || 0)) cache.list = kept;
    } catch { /* no copy: it is loaded from oj.uz */ }
    if (!gone) draw();
  }
  // A verdict marks its problem in the kept list.
  const onVerdict = (run) => { if (run.phase === 'done' && run.id.startsWith('OJUZ-')) readKept(); };
  let offSubmission = null;

  const clock = setInterval(drawSummary, 30000);
  return {
    summary,
    place: olympiad.id,
    fromTop,
    el: h('section', { 'aria-label': 'oj.uz' }, picker, note, body),
    async mounted() { // resolves when the kept list is on screen
      redraw = draw;
      front = cache;
      wake();
      store.set(LAST, olympiad.id);
      keepAddress(); // "#/ojuz" alone would lead Back to whatever was opened later
      document.title = `${olympiad.short} - oj.uz - CF Practice`;
      if (fromTop) picker.querySelector('[aria-current]').focus({ preventScroll: true }); // so the Tab key goes on from there
      draw();
      window.addEventListener('focus', onReturn);
      offSubmission = onSubmission(onVerdict);
      await onReturn();
    },
    onState() {}, // nothing here depends on Codeforces
    destroy() {
      gone = true;
      if (redraw === draw) redraw = null;
      clearInterval(clock);
      clearTimeout(timer);
      window.removeEventListener('focus', onReturn);
      offSubmission?.();
    },
  };
}
