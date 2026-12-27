// Validation and URL rules shared by the service worker and the tests. No chrome.* here.
import { contestArea } from '../core/cf.js';

export const APP_ORIGINS = ['http://127.0.0.1:4737', 'http://localhost:4737'];
export const CF_ORIGIN = 'https://codeforces.com';
export const MAX_SOURCE_BYTES = 64 * 1024;

const INDEX_RE = /^[A-Z][0-9A-Z]{0,3}$/i;

function originOf(url) {
  try { return new URL(url).origin; } catch { return null; }
}

/** True only for the top frame of a tab that is showing the app: the local server's page, or the extension's own page. */
export function isAppSender(sender, extensionId) {
  const own = `chrome-extension://${extensionId}/app.html`;
  if (sender?.id === extensionId && sender.tab && sender.frameId === 0 && sender.url?.split(/[?#]/)[0] === own) return true;
  return Boolean(sender && sender.id === extensionId && sender.tab && sender.frameId === 0 &&
    APP_ORIGINS.includes(originOf(sender.tab.url)) && APP_ORIGINS.includes(originOf(sender.url)));
}

export function isCodeforcesSender(sender, extensionId) {
  return Boolean(sender && sender.id === extensionId && sender.tab && sender.frameId === 0 &&
    originOf(sender.url) === CF_ORIGIN);
}

/** Returns {ok:true, job} with only the known fields, or {ok:false, error}. */
export function validateRequest(msg) {
  const bad = (error) => ({ ok: false, error });
  if (!msg || typeof msg !== 'object') return bad('The request was not understood.');
  const { reqId, type, contestId, index, source, language } = msg;
  if (!(typeof reqId === 'string' && reqId.length > 0 && reqId.length <= 100) && !Number.isSafeInteger(reqId)) {
    return bad('The request has no valid id.');
  }
  if (type !== 'statement' && type !== 'submit') return bad('Unknown request type.');
  if (!Number.isSafeInteger(contestId) || contestId <= 0) return bad('The contest number is not valid.');
  if (typeof index !== 'string' || !INDEX_RE.test(index)) return bad('The problem letter is not valid.');
  const job = { reqId, type, contestId, index: index.toUpperCase() };
  if (type === 'submit') {
    if (typeof source !== 'string' || !source.trim()) return bad('There is no code to submit.');
    if (new TextEncoder().encode(source).length > MAX_SOURCE_BYTES) return bad('The code is larger than 64 KB.');
    if (typeof language !== 'string' || !language.trim() || language.length > 64) return bad('The language is not valid.');
    job.source = source.replace(/\r\n?/g, '\n');
    job.language = language.trim();
  }
  return { ok: true, job };
}

/** Pages to try, in order. */
export function targetsFor({ type, contestId, index }) {
  if (contestArea(contestId) === 'gym') {
    const base = `${CF_ORIGIN}/gym/${contestId}`;
    return [type === 'statement' ? `${base}/problem/${index}` : `${base}/submit`];
  }
  return type === 'statement'
    ? [`${CF_ORIGIN}/problemset/problem/${contestId}/${index}`, `${CF_ORIGIN}/contest/${contestId}/problem/${index}`]
    : [`${CF_ORIGIN}/contest/${contestId}/submit`, `${CF_ORIGIN}/problemset/submit`];
}

export function loginUrl(backUrl) {
  return `${CF_ORIGIN}/enter?back=${encodeURIComponent(new URL(backUrl).pathname)}`;
}

/** The page Codeforces moves to once it has accepted a submission. */
export function isSubmissionsPage(url, contestId) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (u.origin !== CF_ORIGIN) return false;
  const area = contestArea(contestId);
  return new RegExp(`^/${area}/${contestId}/my/?$`).test(u.pathname)
    || (area === 'contest' && /^\/problemset\/status\/?$/.test(u.pathname));
}
