// The CSES tab: its summary, a few suggestions, and every task by section.
import { api, get, query } from '../api.js';
import { ago, fill, h, select } from '../dom.js';
import { onSubmission } from '../submit.js';
import { loadList } from './client.js';
import { suggestTasks } from './suggest.js';

const LOGIN = 'https://cses.fi/login';
const PAUSE = 60000; // between list requests that nobody asked for
const FOCUS_PAUSE = 5000; // the same while signed out, when the person comes back

// Kept while the app is open, so going back to the tab shows the list at once.
const cache = { list: null, error: '', tried: 0, loading: null, signingIn: false };
let redraw = null; // draws the tab that is on screen, if any
let seed = null;

function refresh() {
  if (cache.loading) return;
  cache.tried = Date.now();
  cache.loading = Promise.resolve().then(loadList).then((list) => {
    cache.list = list;
    cache.error = '';
    if (list.account != null) cache.signingIn = false;
    api('PUT', '/api/cses', { list }).catch(() => {}); // only a copy: the list on screen is still right
  }, (e) => { cache.error = e.message || 'CSES could not be read.'; }).finally(() => { cache.loading = null; redraw?.(); });
  redraw?.();
}

// `summary` goes above the tabs, `el` below them.
export function csesView(params = new URLSearchParams()) {
  if (seed === null) {
    const d = new Date();
    seed = d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(); // the same suggestions all day
  }
  const filter = { q: params.get('q') || '', section: params.get('section') || '', status: params.get('status') || 'all' };
  const shown = new Map();
  let timer = 0;

  const summary = h('section', { class: 'summary', 'aria-label': 'Your CSES progress' });
  const next = h('div', { class: 'cses-next' });
  const list = h('div', { class: 'cses-list' });
  const sections = select({ name: 'section' }, [['', 'All sections']], filter.section);
  const status = h('label', null, 'Show', select({ name: 'status' },
    [['all', 'All'], ['unsolved', 'Unsolved'], ['attempted', 'Attempted'], ['solved', 'Solved']], filter.status));
  const form = h('form', { class: 'filters cses-filters', role: 'search', 'aria-label': 'CSES filters',
    onsubmit: (e) => e.preventDefault(),
    oninput: () => {
      for (const [k, v] of new FormData(form)) filter[k] = v.trim();
      const kept = query({ ...filter, status: filter.status === 'all' ? '' : filter.status });
      history.replaceState(null, '', `#/cses${kept}`); // so that Back returns to the same results
      drawTasks();
    } },
  h('label', { class: 'grow' }, 'Search', h('input', { type: 'search', name: 'q', placeholder: 'Task name', value: filter.q, autocomplete: 'off' })),
  h('label', null, 'Section', sections), status);
  const body = h('div', { hidden: true }, next, form, list);
  const note = h('div', { class: 'note' });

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
    const data = cache.list;
    const busy = Boolean(cache.loading);
    const signedIn = data?.account != null;
    const count = (s) => data.tasks.filter((t) => t.status === s).length;
    const counts = !data ? [] : signedIn
      ? [['Solved', `${count('solved')} of ${data.tasks.length}`], ['Attempted, not solved', count('attempted')]]
      : [['Tasks', data.tasks.length]];
    const error = !busy && cache.error;
    let text = data ? `Updated ${ago(data.fetchedAt)}` : 'Not loaded yet';
    if (busy) text = 'Updating from CSES';
    else if (error && data) text = `Update failed: ${error} Showing data from ${ago(data.fetchedAt)}.`;
    put(summary, [data?.account, counts, text, busy], () => [
      h('div', { class: 'who' },
        h('h1', null, signedIn ? data.account : 'CSES Problem Set'),
        signedIn ? h('p', { class: 'muted' }, 'CSES account')
          : data && h('p', { class: 'muted' }, 'Not signed in. ',
            h('a', { href: LOGIN, target: '_blank', rel: 'noopener', onclick: () => { cache.signingIn = true; } }, 'Sign in to CSES'),
            ' to submit and to see what you have solved.')),
      counts.length > 0 && h('dl', { class: 'counts' }, counts.map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, String(v))))),
      h('div', { class: 'sync' }, h('span', { class: error && data ? 'bad' : 'muted', role: 'status' }, text),
        // Not `disabled`, which would drop the keyboard focus. refresh() ignores a press while it is busy.
        h('button', { type: 'button', class: 'small', 'data-id': 'update', 'aria-disabled': busy ? 'true' : null, onclick: refresh }, 'Update'))]);
  }

  const rows = (tasks, marks) => h('ul', { class: 'problems cses' }, tasks.map((t) => h('li', { class: !marks ? null : { solved: 'is-solved', attempted: 'is-tried' }[t.status] ?? null }, h('a', { href: `#/cses/${t.taskId}` },
    h('span', { class: 'pname' }, t.name, t.reason && h('span', { class: 'reason' }, t.reason)),
    h('span', { class: 'pstatus' }, !marks ? '' : t.status === 'solved' ? 'Solved' : t.status === 'attempted' ? 'Attempted' : ''),
    h('span', { class: 'psolved' }, t.solvedBy == null || /^Solved by/.test(t.reason) ? '' : `${t.solvedBy.toLocaleString()} solved it`)))));

  function drawNext() {
    const { list: data } = cache;
    const tasks = suggestTasks(data, { count: 5, seed });
    put(next, [tasks, data.account], () => [
      h('div', { class: 'section-head' }, h('h2', null, 'Suggested next'),
        tasks.length > 0 && h('button', { type: 'button', class: 'small', 'data-id': 'more', onclick: () => { seed = Math.floor(Math.random() * 1e9); drawNext(); } }, 'New suggestions')),
      tasks.length ? rows(tasks, data.account != null) : h('p', { class: 'muted' }, 'Nothing left to suggest.')]);
  }

  function drawTasks() {
    const { list: data } = cache;
    const marks = data.account != null;
    const q = filter.q.toLowerCase();
    const wanted = !marks ? 'all' : filter.status; // signed out, nobody knows what is solved
    const match = (t) => (!q || t.name.toLowerCase().includes(q)) && (!filter.section || t.section === filter.section)
      && (wanted === 'unsolved' ? t.status !== 'solved' : wanted === 'all' || t.status === wanted);
    const found = data.tasks.filter(match);
    next.hidden = Boolean(q || filter.section || wanted !== 'all'); // the results take the place of the suggestions
    put(list, [found, data.sections, data.tasks.map((t) => t.status), marks], () => found.length === 0
      ? h('p', { class: 'muted note' }, 'No task matches these filters.')
      : [h('p', { class: 'muted intro', role: 'status' }, `${found.length} ${found.length === 1 ? 'task' : 'tasks'}`),
        data.sections.map((name) => {
          const mine = found.filter((t) => t.section === name);
          if (!mine.length) return null;
          const all = data.tasks.filter((t) => t.section === name);
          return h('section', { 'aria-label': name },
            h('div', { class: 'section-head' }, h('h2', null, name), h('span', { class: 'muted' }, marks
              ? `${all.filter((t) => t.status === 'solved').length} of ${all.length} solved` : `${mine.length} ${mine.length === 1 ? 'task' : 'tasks'}`)),
            rows(mine, marks));
        })]);
  }

  function draw() {
    drawSummary();
    const { list: data, error, loading } = cache;
    body.hidden = !data;
    note.hidden = Boolean(data);
    if (!data) {
      put(note, [error, Boolean(loading)], () => [
        error && !loading ? h('p', { class: 'bad', role: 'alert' }, error) : h('p', { class: 'muted' }, 'Loading the CSES tasks'),
        // Stays while it loads, so that the keyboard focus is not lost.
        error && h('button', { type: 'button', 'data-id': 'retry', 'aria-disabled': loading ? 'true' : null, onclick: refresh }, 'Try again')]);
      return;
    }
    status.hidden = data.account == null;
    put(sections, data.sections, () => [['', 'All sections'], ...data.sections.map((s) => [s, s])].map(([v, l]) => h('option', { value: v }, l)));
    if (filter.section && !data.sections.includes(filter.section)) filter.section = '';
    sections.value = filter.section;
    drawNext();
    drawTasks();
  }

  // Loads the list again now, or when `pause` has passed since the last time.
  function auto(pause = PAUSE) {
    clearTimeout(timer);
    const wait = Math.min(pause, pause - (Date.now() - Math.max(cache.tried, cache.list?.fetchedAt || 0)));
    if (wait <= 0 || (cache.signingIn && cache.list?.account == null)) refresh();
    else timer = setTimeout(() => { if (!document.hidden) auto(pause); }, wait);
  }

  // Coming back to the window or to this tab may mean coming back from the sign-in page, however it was opened.
  const onReturn = () => auto(cache.list && cache.list.account == null ? FOCUS_PAUSE : PAUSE);

  async function readKept() {
    try {
      const { list: kept } = await get('/api/cses');
      if (kept && kept.fetchedAt >= (cache.list?.fetchedAt || 0)) cache.list = kept;
    } catch { /* no copy: it is loaded from CSES */ }
    if (!gone) draw();
  }
  // A verdict marks its task in the kept list.
  let offSubmission = null;
  const onVerdict = (run) => { if (run.phase === 'done' && run.id.startsWith('CSES-')) readKept(); };

  let gone = false;
  const clock = setInterval(drawSummary, 30000);
  return {
    summary,
    el: h('section', { 'aria-label': 'CSES' }, note, body),
    async mounted() { // resolves when the kept list is on screen
      redraw = draw;
      draw();
      window.addEventListener('focus', onReturn);
      offSubmission = onSubmission(onVerdict);
      await readKept();
      if (!gone) onReturn();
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
