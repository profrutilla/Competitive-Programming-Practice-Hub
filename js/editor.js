import { basicSetup, Compartment, cpp, EditorState, EditorView, indentUnit, indentWithTab, keymap, oneDark } from '/vendor/codemirror.js';

export const STARTER = `#include <bits/stdc++.h>
using namespace std;

void solve() {
    
}

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);

    solve();
    return 0;
}
`;

export function createEditor(parent, text, onChange) {
  const theme = new Compartment();
  let quiet = false;
  const pick = () => (document.documentElement.dataset.theme === 'dark' ? oneDark : []);
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: text,
      selection: text === STARTER ? { anchor: STARTER.indexOf('    \n}') + 4 } : undefined,
      extensions: [
        basicSetup, cpp(), indentUnit.of('    '), EditorState.tabSize.of(4), keymap.of([indentWithTab]), theme.of(pick()),
        EditorView.contentAttributes.of({ 'aria-label': 'C++ code. Press Escape, then Tab, to leave the editor.' }),
        EditorView.updateListener.of((u) => { if (u.docChanged && !quiet) onChange(u.state.doc.toString()); }),
      ],
    }),
  });
  const swap = () => view.dispatch({ effects: theme.reconfigure(pick()) });
  window.addEventListener('themechange', swap);
  return {
    text: () => view.state.doc.toString(),
    focus: () => view.focus(),
    /** Shows other code without counting it as typed. */
    set(code) {
      quiet = true;
      try { view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: code } }); } finally { quiet = false; }
    },
    goTo(line, col) {
      const l = view.state.doc.line(Math.min(Math.max(1, line), view.state.doc.lines));
      view.dispatch({ selection: { anchor: Math.min(l.to, l.from + Math.max(0, col - 1)) }, scrollIntoView: true });
      view.focus();
    },
    destroy() { window.removeEventListener('themechange', swap); view.destroy(); },
  };
}
