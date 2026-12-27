// First launch: asks whose Codeforces history to read.
import { saveSettings } from './state.js';
import { h, handleInput } from './dom.js';

export function welcomeView() {
  const status = h('p', { role: 'alert', class: 'bad' });
  const input = handleInput('');
  const button = h('button', { class: 'primary' }, 'Continue');
  const form = h('form', { class: 'form', onsubmit: async (e) => {
    e.preventDefault();
    button.disabled = true;
    status.textContent = '';
    try {
      await saveSettings({ handle: input.value.trim() }); // the new state replaces this screen
    } catch (err) { status.textContent = err.message; }
    button.disabled = false;
  } },
    h('label', null, 'Codeforces handle', input,
      h('span', { class: 'muted' }, 'Used to read your solved and unsolved problems. You can change it later in Settings.')),
    h('div', { class: 'pair' }, button, status));
  return {
    el: h('div', { class: 'settings' }, h('h1', null, 'What is your Codeforces handle?'), form),
    mounted() { input.focus(); },
  };
}
