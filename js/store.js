// The browser-only version of server/store.js: one IndexedDB table of name -> value.
export function createStore(name = 'cf-practice') {
  const db = new Promise((resolve, reject) => {
    const open = indexedDB.open(name, 1);
    open.onupgradeneeded = () => open.result.createObjectStore('files');
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  const pending = new Set();

  async function run(mode, use) {
    const tx = (await db).transaction('files', mode);
    const request = use(tx.objectStore('files'));
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('The browser could not save this.'));
    });
  }

  return {
    read: async (key) => (await run('readonly', (s) => s.get(key))) ?? null,
    write(key, value) {
      const job = run('readwrite', (s) => s.put(value, key)).then(() => {});
      const settled = job.catch(() => {}).then(() => pending.delete(settled));
      pending.add(settled);
      return job;
    },
    flush: () => Promise.all(pending),
  };
}
