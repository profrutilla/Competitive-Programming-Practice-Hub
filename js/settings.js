import { get } from './api.js';
import { app, saveSettings } from './state.js';
import { checkExtension, ext } from './ext.js';
import { fill, h, handleInput, select } from './dom.js';
import { rangeProblem, resetSuggestFilter } from './home.js';
import { compilerSteps, installSteps, STD, SUBMIT_LANGUAGES } from './setup.js';

export function settingsView() {
  const box = h('div', null, h('p', { class: 'muted' }, 'Loading'));
  const extension = h('div', null, h('p', { class: 'muted' }, 'Checking'));
  const compiler = h('div', null, h('p', { class: 'muted' }, 'Checking'));
  let drawn = false;

  const showCompiler = (c) => fill(compiler, c.found
    ? h('p', null, `${c.name ?? 'g++'} ${c.version}${c.bits ? `, ${c.bits}-bit` : ''}`, h('br'), c.note ?? h('code', { class: 'path' }, c.path))
    : compilerSteps(recheck));
  const recheck = async () => { const c = await get('/api/compiler?refresh=1'); if (c.found) showCompiler(c); return c; };
  get('/api/compiler').then(showCompiler, (e) => fill(compiler, h('p', { class: 'bad' }, e.message)));
  checkExtension().then((ok) => fill(extension, ok ? h('p', null, `Connected${ext.version ? `, version ${ext.version}` : ''}`) : installSteps()));

  return {
    el: h('div', { class: 'settings' }, h('h1', null, 'Settings'), box,
      h('h2', null, 'Browser extension'), extension, h('h2', null, 'C++ compiler'), compiler),
    onState(state) { if (!drawn) { drawn = true; fill(box, form(state)); } }, // later polls must not undo what is being typed
  };
}

function form({ handle, settings }) {
  const status = h('p', { role: 'status' });
  const button = h('button', { class: 'primary' }, 'Save');
  const rating = (name, value) => h('input', { type: 'number', name, min: 800, max: 3500, step: 100, value: value ?? '', placeholder: 'Automatic' });
  const handleBox = handleInput(handle || settings.handle || '');
  handleBox.required = Boolean(handleBox.value); // CSES works without one
  const el = h('form', { class: 'form', oninput: () => { status.textContent = ''; }, onsubmit: async (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(el));
    const problem = rangeProblem(v.minRating, v.maxRating);
    if (problem) { status.className = 'bad'; status.textContent = problem; return; }
    button.disabled = true;
    try {
      await saveSettings({
        ...(v.handle.trim() && { handle: v.handle.trim() }), std: v.std, submitLanguage: v.submitLanguage,
        minRating: v.minRating === '' ? null : Number(v.minRating), maxRating: v.maxRating === '' ? null : Number(v.maxRating),
      });
      resetSuggestFilter();
      status.className = '';
      status.textContent = 'Saved';
    } catch (err) { status.className = 'bad'; status.textContent = err.message; }
    button.disabled = false;
  } },
    h('label', null, 'Codeforces handle',
      handleBox,
      h('span', { class: 'muted' }, 'Changing this reloads your history from Codeforces.')),
    h('label', null, 'C++ version for running samples', select({ name: 'std' }, STD, settings.std)),
    h('label', null, 'Language when submitting', select({ name: 'submitLanguage' }, SUBMIT_LANGUAGES, settings.submitLanguage)),
    h('fieldset', null, h('legend', null, 'Default rating range for suggestions'),
      h('div', { class: 'pair' }, h('label', null, 'From', rating('minRating', settings.minRating)), h('label', null, 'To', rating('maxRating', settings.maxRating))),
      h('span', { class: 'muted' }, 'Leave empty to follow your rating.')),
    h('div', { class: 'pair' }, button, status));
  return el;
}
