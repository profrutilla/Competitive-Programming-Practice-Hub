// The kept problem lists, one for each olympiad that was opened, and who was signed in last.
import { api, get } from '../api.js';
import { store } from '../dom.js';
import { improve } from './marks.js';
import { OLYMPIADS } from './olympiads.js';

export const readList = async (olympiad) => (await get(`/api/ojuz/${olympiad}`)).list;
export const keepList = (olympiad, list) => api('PUT', `/api/ojuz/${olympiad}`, { list });
const readAll = () => Promise.all(OLYMPIADS.map(async (olympiad) => ({ olympiad, list: await readList(olympiad.id).catch(() => null) })));

const WHO = 'cfp:ojuz-account'; // all tabs of the app share it
/** Who was signed in on the newest page that was read: a name, '' for a name that the page hides, null for nobody, undefined before the first page. */
export const lastAccount = () => store.get(WHO)?.account;
/** Returns whether that changed. */
export function noteAccount(account) {
  if (lastAccount() === account) return false;
  store.set(WHO, { account });
  return true;
}

/** The list without the marks of somebody else: each olympiad is only updated while it is open, so its list can be of who was signed in long ago. */
export function shownList(list) {
  const account = lastAccount();
  if (!list || account === undefined || account === list.account) return list;
  return { ...list, account, unread: true, tasks: list.tasks.map((t) => ({ ...t, status: 'none', score: null })) };
}

/** {task, list, olympiad, round} of a problem in the kept lists, or null. */
export async function findTask(id) {
  for (const { olympiad, list: kept } of await readAll()) {
    const list = shownList(kept);
    const task = list?.tasks.find((t) => t.id === id);
    if (task) return { task, list, olympiad, round: list.rounds.find((r) => r.id === task.round) };
  }
  return null;
}

/** A new verdict, in every list that has the problem and belongs to who is signed in. */
export async function keepVerdict(id, submission) {
  for (const { olympiad, list } of await readAll()) {
    const task = list?.account != null && shownList(list) === list && list.tasks.find((t) => t.id === id);
    if (task && improve(task, submission)) await keepList(olympiad.id, list);
  }
}
