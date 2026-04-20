// hasura.js — GraphQL RLS probe via introspection.
// Hasura exposes /v1/graphql. Permissions are role-based; we attempt to query
// each object type with tokenA, tokenB, and no auth (anonymous role).

import { request, sleep } from "../http.js";

function joinUrl(base, path) {
  const b = base.replace(/\/+$/, "");
  const p = path.replace(/^\/+/, "");
  return `${b}/${p}`;
}

function ensureGraphqlUrl(baseUrl) {
  if (/\/v1\/graphql\/?$/.test(baseUrl)) return baseUrl.replace(/\/+$/, "");
  if (/\/graphql\/?$/.test(baseUrl)) return baseUrl.replace(/\/+$/, "");
  return joinUrl(baseUrl, "/v1/graphql");
}

function headers({ token, adminSecret } = {}) {
  const h = { "Content-Type": "application/json" };
  if (token) h["Authorization"] = `Bearer ${token}`;
  if (adminSecret) h["x-hasura-admin-secret"] = adminSecret;
  return h;
}

const INTROSPECTION_QUERY = `{
  __schema {
    queryType { name }
    types {
      name
      kind
      fields { name type { name kind ofType { name kind } } }
    }
  }
}`;

export async function discover(baseUrl, { token, adminSecret, timeoutMs } = {}) {
  const url = ensureGraphqlUrl(baseUrl);
  const res = await request(url, {
    method: "POST",
    headers: headers({ token, adminSecret }),
    body: JSON.stringify({ query: INTROSPECTION_QUERY }),
    timeoutMs
  });
  if (!res.ok || !res.body || !res.body.data) {
    return { tables: [], raw: res };
  }
  const schema = res.body.data.__schema;
  const queryTypeName = schema.queryType?.name || "query_root";
  const queryType = schema.types.find((t) => t.name === queryTypeName);
  if (!queryType) return { tables: [], raw: res };

  // Filter to table-like query fields. Hasura table queries return a list of
  // an object type. Skip aggregate / by_pk variants.
  const tables = [];
  for (const field of queryType.fields || []) {
    const name = field.name;
    if (/_aggregate$|_by_pk$/.test(name)) continue;
    if (/^__/.test(name)) continue;
    tables.push({ name, columns: [] });
  }
  return { tables, raw: res, schema };
}

export async function probeTable(baseUrl, table, { token, adminSecret, limit = 5, timeoutMs } = {}) {
  const url = ensureGraphqlUrl(baseUrl);
  const gql = `query { ${table}(limit: ${limit}) { __typename } }`;
  const res = await request(url, {
    method: "POST",
    headers: headers({ token, adminSecret }),
    body: JSON.stringify({ query: gql }),
    timeoutMs
  });
  const rows = res.body?.data?.[table] || [];
  const errors = res.body?.errors || [];
  return {
    status: res.status,
    ok: res.ok && errors.length === 0,
    rows: Array.isArray(rows) ? rows : [],
    errors,
    url
  };
}

/**
 * Richer probe that asks for a small set of likely-sensitive fields on each
 * type. Used once per table when we want ownership/PII detection.
 *
 * fields is a list of field names to request. We try each as a best-effort —
 * any that doesn't exist will come back as an error and we fall back to
 * __typename-only.
 */
export async function probeTableWithFields(baseUrl, table, fields, { token, adminSecret, limit = 5, timeoutMs } = {}) {
  const url = ensureGraphqlUrl(baseUrl);
  const safe = fields.filter((f) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(f));
  const selection = ["__typename", "id", ...safe].join(" ");
  const gql = `query { ${table}(limit: ${limit}) { ${selection} } }`;
  const res = await request(url, {
    method: "POST",
    headers: headers({ token, adminSecret }),
    body: JSON.stringify({ query: gql }),
    timeoutMs
  });
  const rows = res.body?.data?.[table] || [];
  const errors = res.body?.errors || [];
  return {
    status: res.status,
    ok: res.ok && errors.length === 0,
    rows: Array.isArray(rows) ? rows : [],
    errors,
    url
  };
}

export const hasuraBackend = {
  name: "hasura",
  discover,
  probeTable,
  probeTableWithFields,
  async probeAll(baseUrl, tables, opts = {}) {
    const results = {};
    for (const t of tables) {
      results[t] = await probeTable(baseUrl, t, opts);
      if (opts.delayMs) await sleep(opts.delayMs);
    }
    return results;
  }
};

export default hasuraBackend;
