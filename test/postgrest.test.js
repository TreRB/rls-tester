import { test } from "node:test";
import assert from "node:assert/strict";
import postgrestBackend from "../src/backends/postgrest.js";
import { installFetchMock } from "./mock-fetch.js";

test("postgrest.probeTable sends bearer token (no apikey header)", async () => {
  let seen = null;
  const restore = installFetchMock(async (url, init) => {
    seen = { url, init };
    return { status: 200, body: [{ id: 1 }] };
  });
  try {
    await postgrestBackend.probeTable("https://api.example.com", "items", { token: "t" });
    assert.equal(seen.init.headers["Authorization"], "Bearer t");
    assert.ok(!("apikey" in seen.init.headers));
    assert.ok(seen.url.endsWith("/items?limit=5"));
  } finally { restore(); }
});

test("postgrest.discover parses OpenAPI", async () => {
  const restore = installFetchMock(async () => ({
    status: 200,
    body: {
      swagger: "2.0",
      definitions: {
        widgets: { type: "object", properties: { id: {}, user_id: {} } }
      }
    }
  }));
  try {
    const r = await postgrestBackend.discover("https://api.example.com");
    assert.equal(r.tables.length, 1);
    assert.equal(r.tables[0].name, "widgets");
  } finally { restore(); }
});
