// Autosave. Every change goes to localStorage at once, and stays there until the server has confirmed it.
import { api } from './api.js';
import { store } from './dom.js';

const savers = new Map();
const key = (id) => `cfp:draft:${id}`;

export function saverFor(id) {
  if (!savers.has(id)) savers.set(id, new Saver(id));
  return savers.get(id);
}
export const readDraft = (id) => {
  const s = savers.get(id);
  if (s?.dirty) return s.text;
  const d = store.get(key(id));
  return typeof d?.code === 'string' ? d.code : null;
};

class Saver {
  constructor(id) {
    this.id = id; this.text = null; this.dirty = false; this.kept = true;
    this.running = null; this.timer = 0; this.failures = 0; this.onstatus = null;
  }
  change(text) {
    this.text = text;
    this.dirty = true;
    this.kept = store.set(key(this.id), { code: text, at: Date.now() });
    this.report('unsaved');
    this.later(this.failures ? 3000 : 800);
  }
  later(ms) { clearTimeout(this.timer); this.timer = setTimeout(() => this.flush(), ms); }
  report(status) { this.status = status; this.onstatus?.(status, this.kept); }

  // Resolves true when the server has the latest text.
  flush({ keepalive = false } = {}) {
    clearTimeout(this.timer);
    if (keepalive && this.dirty && new Blob([this.text]).size < 50000) {
      api('PUT', `/api/code/${this.id}`, { code: this.text }, { keepalive: true }).catch(() => {}); // the local draft remains
    }
    this.running ??= this.run().finally(() => { this.running = null; });
    return this.running;
  }
  async run() {
    while (this.dirty) {
      const text = this.text;
      this.report('saving');
      try {
        await api('PUT', `/api/code/${this.id}`, { code: text });
      } catch {
        this.failures++;
        this.report('error');
        this.later(Math.min(30000, 2000 * 2 ** (this.failures - 1)));
        return false;
      }
      this.failures = 0;
      if (this.text !== text) continue;
      this.dirty = false;
      if (store.get(key(this.id))?.code === text) store.remove(key(this.id));
      this.report('saved');
    }
    return true;
  }
}

const flushAll = () => { for (const s of savers.values()) if (s.dirty) s.flush({ keepalive: true }); };
window.addEventListener('pagehide', flushAll);
document.addEventListener('visibilitychange', () => { if (document.hidden) flushAll(); });
window.addEventListener('beforeunload', (e) => {
  if ([...savers.values()].some((s) => s.dirty && !s.kept)) e.preventDefault(); // nowhere else holds this text
});
