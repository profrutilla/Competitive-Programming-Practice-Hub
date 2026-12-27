// Light or dark. Runs in <head> as a plain script, before anything is drawn, so that the page never flashes.
// Follows the browser until the person picks the other one; picking the browser's own again follows it again.
(() => {
  const KEY = 'cfp:theme';
  const root = document.documentElement;
  const system = matchMedia('(prefers-color-scheme: dark)');
  const own = () => (system.matches ? 'dark' : 'light');
  let picked = null;
  const read = () => { try { picked = localStorage.getItem(KEY); } catch { /* keep the one in use */ } };

  function apply() {
    const theme = ['light', 'dark'].includes(picked) ? picked : own();
    const button = document.getElementById('theme');
    if (button) button.textContent = theme === 'dark' ? 'Light mode' : 'Dark mode';
    if (root.dataset.theme === theme) return;
    root.dataset.theme = theme;
    window.dispatchEvent(new Event('themechange')); // the editor has colours of its own
  }

  function swap() {
    const theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
    picked = theme === own() ? null : theme;
    try { if (picked) localStorage.setItem(KEY, picked); else localStorage.removeItem(KEY); } catch { /* it lasts until a reload */ }
    apply();
  }

  read();
  apply();
  system.addEventListener('change', apply);
  window.addEventListener('storage', (e) => { if (e.key === KEY || e.key === null) { read(); apply(); } }); // other tabs of the app
  document.addEventListener('DOMContentLoaded', () => {
    apply();
    document.getElementById('theme').addEventListener('click', swap);
  });
})();
