// A tiny in-memory localStorage so browser-storage code can run under Node.
const store = new Map<string, string>();
const ls = {
  get length() { return store.size; },
  key: (i: number) => [...store.keys()][i] ?? null,
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => { store.set(k, String(v)); },
  removeItem: (k: string) => { store.delete(k); },
  clear: () => store.clear(),
};
(globalThis as unknown as { localStorage: typeof ls }).localStorage = ls;
export {};
