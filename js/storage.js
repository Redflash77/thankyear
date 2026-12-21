// Safe wrappers around localStorage. Private browsing modes, disabled storage
// and full quotas all throw; every call here fails soft instead.

const memory = new Map();
const memoryStore = {
  getItem: (k) => (memory.has(k) ? memory.get(k) : null),
  setItem: (k, v) => { memory.set(k, String(v)); },
  removeItem: (k) => { memory.delete(k); },
};

let cached = null;

export function getStore() {
  if (cached) return cached;
  try {
    const s = globalThis.localStorage;
    const probe = '__thankyear_probe__';
    s.setItem(probe, '1');
    s.removeItem(probe);
    cached = s;
  } catch {
    cached = memoryStore;
  }
  return cached;
}

export function loadJSON(key, fallback = null, store = getStore()) {
  try {
    const raw = store.getItem(key);
    if (raw == null) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

/** Returns true when saved, false when the browser refused (quota, disabled). */
export function saveJSON(key, value, store = getStore()) {
  try {
    store.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function removeKey(key, store = getStore()) {
  try {
    store.removeItem(key);
  } catch {
    /* ignore */
  }
}
