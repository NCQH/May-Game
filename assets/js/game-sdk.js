// Minimal game SDK: versioned local store with a structured save result.
// Games adopt it through game-kit; no renderer or engine dependency lives here.
const DEFAULT_PREFIX = "may-game:v1:";

/**
 * @typedef {{ok: true, savedAt: number} | {ok: false, reason: 'quota'|'denied'|'unknown'}} SaveResult
 */

/**
 * @param {string} id
 * @param {{prefix?: string, onError?: (reason: string) => void}} [options]
 */
export function createStore(id, { prefix = DEFAULT_PREFIX, onError = () => {} } = {}) {
  const key = prefix + id;
  return {
    /** @returns {Record<string, unknown> | null} */
    read() {
      try {
        const value = JSON.parse(localStorage.getItem(key) || "null");
        return value && typeof value === "object" && !Array.isArray(value) ? value : null;
      } catch { return null; }
    },
    /** @param {Record<string, unknown>} record @returns {SaveResult} */
    save(record) {
      try {
        localStorage.setItem(key, JSON.stringify({ ...record, version: record.version ?? 1, updatedAt: Date.now() }));
        return { ok: true, savedAt: Date.now() };
      } catch (error) {
        const reason = error?.name === "QuotaExceededError" ? "quota"
          : error?.name === "SecurityError" ? "denied" : "unknown";
        onError(reason);
        return { ok: false, reason };
      }
    },
    /** @param {Record<string, unknown>} record */
    write(record) { return this.save(record).ok; },
  };
}
