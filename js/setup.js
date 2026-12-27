// Setup help, shared by the problem and settings screens.
import { copyButton, h } from './dom.js';

export const STD = [['c++17', 'C++17'], ['c++20', 'C++20'], ['c++23', 'C++23']];
export const SUBMIT_LANGUAGES = ['C++17', 'C++20', 'C++23'];
const SETUP = 'node scripts/setup-clang.mjs';
const RELEASE = 'https://github.com/profrutilla/Competitive-Programming-Practice-Hub/releases/tag/clang-assets-v1';

export function installSteps() {
  return h('div', { class: 'steps' },
    h('p', null, h('strong', null, 'The browser extension is not connected.'), ' It fetches statements and submits with your own Codeforces login.'),
    h('ol', null,
      h('li', null, 'Open ', h('code', null, 'chrome://extensions'), ' (or ', h('code', null, 'edge://extensions'), ').'),
      h('li', null, 'Turn on Developer mode.'),
      h('li', null, 'Choose Load unpacked and select the folder containing ', h('code', null, 'manifest.json'), '.'),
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
      note.textContent = c.found ? 'Compiler found.' : 'Still not found. Install the files in the same folder you loaded as an extension, then reload the extension.';
    } catch (e) { note.textContent = e.message; }
    button.disabled = false;
  } }, 'Check again');
  return h('div', { class: 'steps' },
    h('p', null, h('strong', null, 'The browser compiler files are missing.'), ' Local C++ runs need these files. Submitting works without them.'),
    h('ol', null,
      h('li', null, 'With Node.js 22 or later, open a terminal in the extension folder.'),
      h('li', null, 'Run this command to download and verify the compiler from the ',
        h('a', { href: RELEASE, target: '_blank', rel: 'noopener noreferrer' }, 'GitHub release'), ':',
        h('div', { class: 'command' }, h('code', null, SETUP), copyButton(() => SETUP))),
      h('li', null, 'Reload the extension from the browser’s extensions page and reopen it.')),
    button, note);
}
