// Helper to patch globalThis.fetch with a mock for a test block.

export function installFetchMock(handler) {
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const res = await handler(String(url), init);
    const status = res.status ?? 200;
    const bodyStr = typeof res.body === "string" ? res.body : JSON.stringify(res.body ?? null);
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: {
        forEach: (fn) => {
          Object.entries(res.headers || {}).forEach(([k, v]) => fn(v, k));
        }
      },
      text: async () => bodyStr
    };
  };
  return () => { globalThis.fetch = original; };
}
