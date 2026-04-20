// postgrest.js — pure PostgREST target.
// Identical wire protocol to Supabase but without the apikey header convention.

import { request, sleep } from "../http.js";

function joinUrl(base, path) {
  const b = base.replace(/\/+$/, "");
  const p = path.replace(/^\/+/, "");
  return `${b}/${p}`;
}

function authHeaders({ token }) {
  const headers = {};
  if (token) headers["Authorization"] = `Bearer ${token}`;
  return headers;
}

export async function discover(baseUrl, { token, timeoutMs } = {}) {
  const res = await request(joinUrl(baseUrl, "/"), {
    headers: authHeaders({ token }),
    timeoutMs
  });
  if (!res.ok || !res.body || typeof res.body !== "object") {
    return { tables: [], raw: res };
  }
  const spec = res.body;
  const tables = [];
  const definitions = spec.definitions || spec.components?.schemas || {};
  for (const name of Object.keys(definitions)) {
    const def = definitions[name];
    const props = def?.properties ? Object.keys(def.properties) : [];
    tables.push({ name, columns: props });
  }
  if (tables.length === 0 && spec.paths) {
    for (const path of Object.keys(spec.paths)) {
      const m = path.match(/^\/([A-Za-z0-9_]+)$/);
      if (m) tables.push({ name: m[1], columns: [] });
    }
  }
  return { tables, raw: res };
}

export async function probeTable(baseUrl, table, { token, limit = 5, timeoutMs } = {}) {
  const url = joinUrl(baseUrl, `/${encodeURIComponent(table)}?limit=${limit}`);
  const res = await request(url, {
    headers: authHeaders({ token }),
    timeoutMs
  });
  const rows = Array.isArray(res.body) ? res.body : [];
  return { status: res.status, ok: res.ok, rows, error: res.error, url };
}

export async function writeProbe(baseUrl, table, row, { token, timeoutMs } = {}) {
  const url = joinUrl(baseUrl, `/${encodeURIComponent(table)}`);
  const headers = {
    ...authHeaders({ token }),
    "Content-Type": "application/json",
    "Prefer": "return=representation"
  };
  const res = await request(url, {
    method: "POST",
    headers,
    body: JSON.stringify(row),
    timeoutMs
  });
  return { status: res.status, ok: res.ok, body: res.body, error: res.error };
}

export async function deleteProbe(baseUrl, table, matchColumn, matchValue, { token, timeoutMs } = {}) {
  const url = joinUrl(baseUrl, `/${encodeURIComponent(table)}?${encodeURIComponent(matchColumn)}=eq.${encodeURIComponent(matchValue)}`);
  const res = await request(url, {
    method: "DELETE",
    headers: authHeaders({ token }),
    timeoutMs
  });
  return { status: res.status, ok: res.ok, error: res.error };
}

export const postgrestBackend = {
  name: "postgrest",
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

export default postgrestBackend;
