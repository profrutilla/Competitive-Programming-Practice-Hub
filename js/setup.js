// Setup help, shared by the problem and settings screens.
import { copyButton, h } from './dom.js';

export const STD = [['c++17', 'C++17'], ['c++20', 'C++20'], ['c++23', 'C++23']];
export const SUBMIT_LANGUAGES = ['C++17', 'C++20', 'C++23'];
const WINGET = 'winget install BrechtSanders.WinLibs.POSIX.UCRT';

export function installSteps() {
  return h('div', { class: 'steps' },
    h('p', null, h('strong', null, 'The browser extension is not connected.'), ' It fetches statements and submits with your own Codeforces login.'),
    h('ol', null,
      h('li', null, 'Open ', h('code', null, 'chrome://extensions'), ' (or ', h('code', null, 'edge://extensions'), ').'),
      h('li', null, 'Turn on Developer mode.'),
      h('li', null, 'Choose Load unpacked and select the ', h('code', null, 'extension'), ' folder inside the app folder.'),
      h('li', null, 'Come back here and reload this page.')),
    h('button', { type: 'button', onclick: () => location.reload() }, 'Reload page'));
}

export function compilerSteps(onCheck) {
  const note = h('p', { class: 'muted', role: 'status' });
  const button = h('button', { type: 'button', onclick: async () => {
    button.disabled = true;
    note.textContent = 'Checking';
    try {
      const c = await onCheck();
      note.textContent = c.found ? 'Compiler found.' : 'Still not found. If you just installed it, close the app, start it again and check once more.';
    } catch (e) { note.textContent = e.message; }
    button.disabled = false;
  } }, 'Check again');
  return h('div', { class: 'steps' },
    h('p', null, h('strong', null, 'No C++ compiler was found on this PC.'), ' You need g++ to run samples. Submitting works without it.'),
    h('ol', null,
      h('li', null, 'Open Terminal from the Start menu.'),
      h('li', null, 'Run this command and wait for it to finish:', h('div', { class: 'command' }, h('code', null, WINGET), copyButton(() => WINGET))),
      h('li', null, 'Press Check again.')),
    button, note);
}
