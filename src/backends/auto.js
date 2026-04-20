// auto.js — fingerprint the backend by probing common endpoints.
//
// Order of checks:
//   1. hostname contains supabase.co -> supabase
//   2. GET /rest/v1/ returns OpenAPI -> supabase/postgrest
//   3. POST /v1/graphql with introspection returns a schema -> hasura
//   4. GET /api/collections (or /api/health) -> pocketbase

import { request } from "../http.js";

function trimSlash(u) { return u.replace(/\/+$/, ""); }

export async function detect(baseUrl, { token, anonKey, timeoutMs = 10000 } = {}) {
  const base = trimSlash(baseUrl);

  // Hostname hint
  try {
    const u = new URL(base);
    if (u.hostname.endsWith(".supabase.co") || u.hostname.endsWith(".supabase.in")) {
      return { backend: "supabase", reason: "hostname" };
    }
  } catch { /* ignore */ }

  // Explicit hint in path
  if (/\/rest\/v1\/?$/.test(base)) return { backend: "supabase", reason: "path" };
  if (/\/v1\/graphql\/?$/.test(base) || /\/graphql\/?$/.test(base)) return { backend: "hasura", reason: "path" };

  // Probe PostgREST OpenAPI
  const postgrestHeaders = {};
  if (anonKey) postgrestHeaders["apikey"] = anonKey;
  if (token) postgrestHeaders["Authorization"] = `Bearer ${token}`;
  const pgRes = await request(base + "/rest/v1/", { headers: postgrestHeaders, timeoutMs });
  if (pgRes.ok && pgRes.body && (pgRes.body.swagger || pgRes.body.openapi || pgRes.body.definitions)) {
    return { backend: "supabase", reason: "openapi-at-/rest/v1/" };
  }

  // Probe Hasura introspection
  const hRes = await request(base + "/v1/graphql", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query: "{ __schema { queryType { name } } }" }),
    timeoutMs
  });
  if (hRes.ok && hRes.body?.data?.__schema) {
    return { backend: "hasura", reason: "graphql-introspection" };
  }

  // Probe PocketBase health
  const pbRes = await request(base + "/api/health", { timeoutMs });
  if (pbRes.ok && pbRes.body && (pbRes.body.code === 200 || pbRes.body.message)) {
    return { backend: "pocketbase", reason: "/api/health" };
  }
  // Some PocketBase installs don't expose /api/health but still expose /api/collections
  const pbColl = await request(base + "/api/collections?perPage=1", { timeoutMs });
  if (pbColl.ok && pbColl.body && Array.isArray(pbColl.body.items)) {
    return { backend: "pocketbase", reason: "/api/collections" };
  }

  // Fallback: try root as PostgREST-flavored
  const rootRes = await request(base + "/", { headers: postgrestHeaders, timeoutMs });
  if (rootRes.ok && rootRes.body && (rootRes.body.swagger || rootRes.body.openapi || rootRes.body.definitions)) {
    return { backend: "postgrest", reason: "openapi-at-root" };
  }

  return { backend: null, reason: "unknown" };
}

export default { detect };
