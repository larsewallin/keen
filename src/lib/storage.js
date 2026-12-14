// Where the file contract and its caches keep their records. In the browser without an account (local mode) this
// is the browser's localStorage, as before. With accounts (step 5) the signed-in browser uses an in-memory mirror of
// the records the server sent, and the server runs the same contract per request on an in-memory store loaded from
// Postgres. Only these few calls are used: getItem, setItem, removeItem, key, length.
let current = null;

export const store = () => current ?? globalThis.localStorage;
export function useStore(s) { current = s; }
export function currentStoreIsMemory() { return current instanceof MemoryStore; }

export class MemoryStore {
  constructor(entries = []) { this.map = new Map(entries); }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.map.set(k, String(v)); }
  removeItem(k) { this.map.delete(k); }
  key(i) { return [...this.map.keys()][i] ?? null; }
  get length() { return this.map.size; }
  clear() { this.map.clear(); }
}
