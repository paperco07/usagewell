/** Caches the last good snapshot. Callers that arrive during a run share it. */
export function createSnapshotCache(collect, describe) {
  let cached = null, running = null;
  return function get({ refresh = false } = {}) {
    if (running) return running;
    if (cached && !refresh) return Promise.resolve({ ok: true, snapshot: cached });
    running = (async () => {
      try {
        cached = await collect();
        return { ok: true, snapshot: cached };
      } catch (error) {
        return { ok: false, error: describe(error) };
      } finally { running = null; }
    })();
    return running;
  };
}
