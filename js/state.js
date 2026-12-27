// The latest /api/state, polled every 15 s (faster while a sync is running).
import { api, get } from './api.js';

export const app = { state: null, error: null };
const listeners = new Set();
let timer = 0;
let seq = 0;

export function onState(fn) { listeners.add(fn); return () => listeners.delete(fn); }

export function setState(state, error = null) {
  const prev = app.state;
  if (state) app.state = state;
  app.error = error;
  const changed = !!state && (!prev || prev.version !== state.version || prev.handle !== state.handle);
  for (const fn of [...listeners]) fn(app.state, changed);
}

export async function refreshState() {
  clearTimeout(timer);
  const mine = ++seq;
  try {
    const s = await get('/api/state');
    if (mine === seq) setState(s);
  } catch (e) {
    if (mine === seq) setState(null, e.message);
  } finally {
    if (mine === seq) schedule();
  }
}

function schedule() {
  clearTimeout(timer);
  timer = setTimeout(refreshState, app.state?.sync.status === 'syncing' ? 2000 : 15000);
}

async function change(method, path, body) {
  const s = await api(method, path, body);
  seq++; // a poll that started before this change is out of date
  setState(s);
  schedule();
  return s;
}
export const syncNow = () => change('POST', '/api/sync');
export const saveSettings = (settings) => change('PUT', '/api/settings', settings);

document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshState(); });
