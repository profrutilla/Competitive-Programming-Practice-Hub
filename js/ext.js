// Page side of the browser extension bridge (see CONTRACT.md).
export class ExtError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const pending = new Map();
const listeners = new Set();
export const ext = { version: null };

export function onExtension(fn) { listeners.add(fn); return () => listeners.delete(fn); }

function found(version) {
  const isNew = ext.version === null;
  ext.version = String(version ?? '');
  if (isNew) for (const fn of [...listeners]) fn();
}

window.addEventListener('message', (event) => {
  if (event.source !== window || event.origin !== location.origin) return;
  const m = event.data;
  if (!m || typeof m !== 'object') return;
  if (m.cfp === 'hello') return found(m.version);
  const p = pending.get(m.reqId);
  if (!p) return;
  if (m.cfp === 'progress') p.onProgress?.(String(m.message ?? ''));
  if (m.cfp === 'res') {
    pending.delete(m.reqId);
    clearTimeout(p.timer);
    if (m.ok) p.resolve(m.data);
    else p.reject(new ExtError(String(m.code || 'unknown'), String(m.error || '')));
  }
});

function request(message, timeoutMs, onProgress) {
  return new Promise((resolve, reject) => {
    const reqId = crypto.randomUUID();
    const timer = setTimeout(() => {
      pending.delete(reqId);
      reject(new ExtError('timeout', 'The extension did not answer in time.'));
    }, timeoutMs);
    pending.set(reqId, { resolve, reject, timer, onProgress });
    window.postMessage({ cfp: 'req', reqId, ...message }, location.origin);
  });
}

let checking = null;
// True when the extension answers. The bridge may load after the page, so ask more than once.
export function checkExtension() {
  checking ??= (async () => {
    for (const wait of [300, 700, 1200]) {
      try {
        const data = await request({ type: 'ping' }, wait);
        found(data?.version);
        return true;
      } catch { /* ask again */ }
    }
    ext.version = null;
    return false;
  })().finally(() => { checking = null; });
  return checking;
}

// The extension answers first in every normal case: it allows 5 minutes for a sign-in or check, plus time to submit.
const LONG = 8 * 60 * 1000;
export const requestStatement = (p, onProgress) =>
  request({ type: 'statement', contestId: p.contestId, index: p.index }, LONG, onProgress);
export const requestSubmit = (p, source, language, onProgress) =>
  request({ type: 'submit', contestId: p.contestId, index: p.index, source, language }, LONG, onProgress);
