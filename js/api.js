// Browser-only version of js/api.js: the same calls, answered inside this page instead of by a local server.
import { createDispatch } from '../core/routes.js';
import { createTracker } from '../core/tracker.js';
import { createStore } from './store.js';
import * as runner from './runner.js';

export class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

const ready = (async () => {
  const store = createStore();
  const tracker = await createTracker({ store, fetch: (...a) => fetch(...a), log: console.warn });
  tracker.sync();
  return createDispatch({ store, tracker, getRunner: async () => runner });
})();

export async function api(method, path, body) {
  const url = new URL(path, location.origin);
  try {
    const dispatch = await ready;
    const copy = JSON.stringify(body ?? {});
    const answer = await dispatch({ method, pathname: url.pathname, search: url.search.slice(1), readBody: () => JSON.parse(copy) });
    return structuredClone(answer);
  } catch (err) {
    if (err.status) throw new ApiError(err.message, err.status);
    console.warn(err);
    throw new ApiError('Something went wrong in the app. Reload the page and try again.', 500);
  }
}

export const get = (path) => api('GET', path);

export function query(params) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== '' && v != null) q.set(k, v);
  const s = q.toString();
  return s ? `?${s}` : '';
}
