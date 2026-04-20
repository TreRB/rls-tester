// pocketbase.js — PocketBase collection probe.
// PocketBase exposes /api/collections for schema discovery (requires admin or
// listRule=="") and /api/collections/<slug>/records for row reads.

import { request, sleep } from "../http.js";

function joinUrl(base, path) {
  const b = base.replace(/\/+$/, "");
  const p = path.replace(/^\/+/, "");
  return `${b}/${p}`;
}

function authHeader(token) {
  if (!token) return {};
  // PocketBase accepts raw token (not "Bearer ").
  return { Authorization: token };
}

export async function discover(baseUrl, { token, timeoutMs } = {}) {
  const url = joinUrl(baseUrl, "/api/collections?perPage=500");
  const res = await request(url, {
    headers: authHeader(token),
    timeoutMs
  });
  if (!res.ok || !res.body) return { tables: [], raw: res };
  const items = res.body.items || res.body || [];
  const tables = [];
  for (const c of items) {
    if (!c || !c.name) continue;
    const cols = Array.isArray(c.schema) ? c.schema.map((s) => s.name).filter(Boolean) : [];
    tables.push({ name: c.name, columns: cols, type: c.type, id: c.id });
  }
  return { tables, raw: res };
}

export async function probeTable(baseUrl, collection, { token, limit = 5, timeoutMs } = {}) {
  const url = joinUrl(baseUrl, `/api/collections/${encodeURIComponent(collection)}/records?perPage=${limit}`);
  const res = await request(url, {
    headers: authHeader(token),
    timeoutMs
  });
  const items = res.body?.items;
  const rows = Array.isArray(items) ? items : [];
  return {
    status: res.status,
    ok: res.ok,
    rows,
    error: res.error,
    url
  };
}

export async function writeProbe(baseUrl, collection, row, { token, timeoutMs } = {}) {
  const url = joinUrl(baseUrl, `/api/collections/${encodeURIComponent(collection)}/records`);
  const res = await request(url, {
    method: "POST",
    headers: { ...authHeader(token), "Content-Type": "application/json" },
    body: JSON.stringify(row),
    timeoutMs
  });
  return { status: res.status, ok: res.ok, body: res.body, error: res.error };
}

export async function deleteProbe(baseUrl, collection, recordId, { token, timeoutMs } = {}) {
  const url = joinUrl(baseUrl, `/api/collections/${encodeURIComponent(collection)}/records/${encodeURIComponent(recordId)}`);
  const res = await request(url, {
    method: "DELETE",
    headers: authHeader(token),
    timeoutMs
  });
  return { status: res.status, ok: res.ok, error: res.error };
}

export const pocketbaseBackend = {
  name: "pocketbase",
  discover,
  probeTable,
  writeProbe,
  deleteProbe,
  async probeAll(baseUrl, tables, opts = {}) {
    const results = {};
    for (const t of tables) {
      results[t] = await probeTable(baseUrl, t, opts);
      if (opts.delayMs) await sleep(opts.delayMs);
    }
    return results;
  }
};

export default pocketbaseBackend;
