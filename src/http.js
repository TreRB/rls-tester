// http.js — tiny fetch wrapper with timeout + user-agent.

export const USER_AGENT = "valtik-rls-tester/0.1.0";

export async function request(url, {
  method = "GET",
  headers = {},
  body = undefined,
  timeoutMs = 10000
} = {}) {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), timeoutMs);
  const finalHeaders = {
    "User-Agent": USER_AGENT,
    "Accept": "application/json",
    ...headers
  };
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: finalHeaders,
      body,
      signal: controller.signal
    });
  } catch (err) {
    clearTimeout(t);
    if (err?.name === "AbortError") {
      return { ok: false, status: 0, error: `timeout after ${timeoutMs}ms`, body: null, headers: {} };
    }
    return { ok: false, status: 0, error: err?.message || String(err), body: null, headers: {} };
  }
  clearTimeout(t);
  const text = await res.text().catch(() => "");
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  const responseHeaders = {};
  res.headers.forEach((v, k) => { responseHeaders[k] = v; });
  return {
    ok: res.ok,
    status: res.status,
    body: parsed,
    text,
    headers: responseHeaders,
    error: null
  };
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
