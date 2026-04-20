// supabase.js — PostgREST-style backend probe.
// Supabase exposes a PostgREST-compatible REST API at /rest/v1/ that includes
// an OpenAPI (Swagger) schema at the root path.

import { request, sleep } from "../http.js";

function joinUrl(base, path) {
  const b = base.replace(/\/+$/, "");
  const p = path.replace(/^\/+/, "");
  return `${b}/${p}`;
}

function ensureRestBase(baseUrl) {
  // User can pass https://xyz.supabase.co OR https://xyz.supabase.co/rest/v1
  if (/\/rest\/v1\/?$/.test(baseUrl)) return baseUrl.replace(/\/+$/, "");
  return joinUrl(baseUrl, "/rest/v1");
}

function authHeaders({ token, anonKey }) {
  const headers = {};
  // PostgREST requires the apikey header on Supabase; token acts as Bearer.
  if (anonKey) headers["apikey"] = anonKey;
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
    // If no explicit anon key, reuse the user token as apikey — Supabase
    // accepts this since a user JWT is signed by the same key.
    if (!anonKey) headers["apikey"] = token;
  }
  return headers;
}

export async function discover(baseUrl, { anonKey, token, timeoutMs } = {}) {
  const restBase = ensureRestBase(baseUrl);
  const res = await request(restBase + "/", {
    headers: authHeaders({ token, anonKey }),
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
  // Older OpenAPI 2.0 also lists paths — fall back to that.
  if (tables.length === 0 && spec.paths) {
    for (const path of Object.keys(spec.paths)) {
      const m = path.match(/^\/([A-Za-z0-9_]+)$/);
      if (m) tables.push({ name: m[1], columns: [] });
    }
  }
  return { tables, raw: res };
}

export async function probeTable(baseUrl, table, { token, anonKey, limit = 5, timeoutMs } = {}) {
  const restBase = ensureRestBase(baseUrl);
  const url = `${restBase}/${encodeURIComponent(table)}?limit=${limit}`;
  const res = await request(url, {
    headers: authHeaders({ token, anonKey }),
    timeoutMs
  });
  const rows = Array.isArray(res.body) ? res.body : [];
  return {
    status: res.status,
    ok: res.ok,
    rows,
    error: res.error,
    url
  };
}

export async function writeProbe(baseUrl, table, row, { token, anonKey, timeoutMs } = {}) {
  const restBase = ensureRestBase(baseUrl);
  const url = `${restBase}/${encodeURIComponent(table)}`;
  const headers = {
    ...authHeaders({ token, anonKey }),
    "Content-Type": "application/json",
    "Prefer": "return=representation"
  };
  const res = await request(url, {
    method: "POST",
    headers,
    body: JSON.stringify(row),
    timeoutMs
  });
  return {
    status: res.status,
    ok: res.ok,
    body: res.body,
    error: res.error
  };
}

export async function deleteProbe(baseUrl, table, matchColumn, matchValue, { token, anonKey, timeoutMs } = {}) {
  const restBase = ensureRestBase(baseUrl);
  const url = `${restBase}/${encodeURIComponent(table)}?${encodeURIComponent(matchColumn)}=eq.${encodeURIComponent(matchValue)}`;
  const res = await request(url, {
    method: "DELETE",
    headers: authHeaders({ token, anonKey }),
    timeoutMs
  });
  return {
    status: res.status,
    ok: res.ok,
    error: res.error
  };
}

export const supabaseBackend = {
  name: "supabase",
  discover,
  probeTable,
  writeProbe,
  deleteProbe,
  // async iterator helper so the CLI can await + rate-limit between probes
  async probeAll(baseUrl, tables, opts = {}) {
    const results = {};
    for (const t of tables) {
      results[t] = await probeTable(baseUrl, t, opts);
      if (opts.delayMs) await sleep(opts.delayMs);
    }
    return results;
  }
};

export default supabaseBackend;
