// Runs on the app page. Passes requests from the page to the service worker and answers back.
// The worker may be stopped at any time, so this polls for the answer as well as listening for it.
(() => {
  const POLL_MS = 4000;
  const pending = new Set();
  const version = chrome.runtime.getManifest().version;
  const RELOAD = 'The extension was updated or turned off. Reload this page and try again.';
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const post = (msg) => window.postMessage(msg, location.origin);

  function finish(reqId, reply) {
    if (!pending.delete(reqId)) return;
    post(reply.ok
      ? { cfp: 'res', reqId, ok: true, data: reply.data }
      : { cfp: 'res', reqId, ok: false, code: reply.code, error: reply.error });
  }

  async function toWorker(msg) {
    if (!chrome.runtime?.id) throw new Error('invalidated');
    return chrome.runtime.sendMessage(msg);
  }

  async function start(req) {
    const { reqId } = req;
    if (pending.has(reqId)) return;
    pending.add(reqId);
    // Safe to repeat: the worker recognises a request it already has.
    let ack;
    for (let i = 0; i < 3 && !ack; i++) {
      if (i) await sleep(500);
      ack = await toWorker({ to: 'worker', kind: 'start', req }).catch(() => null);
    }
    if (!ack) return finish(reqId, { ok: false, code: 'unknown', error: RELOAD });
    if (ack.reply) return finish(reqId, ack.reply);
    let misses = 0;
    while (pending.has(reqId)) {
      await sleep(POLL_MS);
      if (!pending.has(reqId)) return;
      const res = await toWorker({ to: 'worker', kind: 'poll', reqId }).catch(() => null);
      if (res?.reply) return finish(reqId, res.reply);
      misses = res?.running ? 0 : misses + 1;
      if (misses >= 3) {
        const extra = req.type === 'submit' ? ' Check your submissions on Codeforces before you submit again.' : '';
        return finish(reqId, { ok: false, code: 'unknown', error: `The extension lost track of this request.${extra}` });
      }
    }
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== location.origin) return;
    const m = event.data;
    if (!m || m.cfp !== 'req' || (typeof m.reqId !== 'string' && typeof m.reqId !== 'number')) return;
    if (m.type === 'ping') {
      if (chrome.runtime?.id) post({ cfp: 'res', reqId: m.reqId, ok: true, data: { version } });
      return;
    }
    start({ reqId: m.reqId, type: m.type, contestId: m.contestId, index: m.index, source: m.source, language: m.language });
  });

  chrome.runtime.onMessage.addListener((m, sender, reply) => {
    if (sender.id !== chrome.runtime.id || m?.to !== 'bridge' || !pending.has(m.reqId)) return;
    if (m.kind === 'progress') post({ cfp: 'progress', reqId: m.reqId, message: m.message });
    if (m.kind === 'done') finish(m.reqId, m.reply);
    reply(true);
  });

  // Tells the worker that requests from an earlier load of this page are no longer wanted.
  toWorker({ to: 'worker', kind: 'init' }).catch(() => {});

  const hello = () => post({ cfp: 'hello', version });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', hello, { once: true });
  else hello();
})();
