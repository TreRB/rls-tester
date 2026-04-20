import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import supabaseBackend from "../src/backends/supabase.js";
import { installFetchMock } from "./mock-fetch.js";

const fixtureOpenAPI = JSON.parse(
  readFileSync(new NodeURL("./fixtures/supabase-openapi.json", import.meta.url), "utf8")
);

test("supabase.discover parses OpenAPI definitions into tables", async () => {
  const restore = installFetchMock(async (url) => {
    if (url.endsWith("/rest/v1/")) return { status: 200, body: fixtureOpenAPI };
    return { status: 404, body: null };
  });
  try {
    const result = await supabaseBackend.discover("https://xyz.supabase.co", { anonKey: "anon" });
    const names = result.tables.map((t) => t.name).sort();
    assert.deepEqual(names, ["comments", "invoices", "posts", "profiles"]);
    const profiles = result.tables.find((t) => t.name === "profiles");
    assert.ok(profiles.columns.includes("email"));
  } finally { restore(); }
});

test("supabase.probeTable returns rows when authorized", async () => {
  const restore = installFetchMock(async (url, init) => {
    assert.ok(url.includes("/rest/v1/posts?limit=5"));
    assert.equal(init.headers["Authorization"], "Bearer tokA");
    assert.equal(init.headers["apikey"], "anonkey");
    return {
      status: 200,
      body: [{ id: "p1", user_id: "user-A", body: "hi" }]
    };
  });
  try {
    const r = await supabaseBackend.probeTable("https://xyz.supabase.co", "posts", {
      token: "tokA",
      anonKey: "anonkey"
    });
    assert.equal(r.rows.length, 1);
    assert.equal(r.rows[0].user_id, "user-A");
  } finally { restore(); }
});

test("supabase.probeTable handles RLS-blocked response", async () => {
  const restore = installFetchMock(async () => ({ status: 401, body: { message: "JWT required" } }));
  try {
    const r = await supabaseBackend.probeTable("https://xyz.supabase.co", "secrets", { token: "t" });
    assert.equal(r.ok, false);
    assert.deepEqual(r.rows, []);
  } finally { restore(); }
});

test("supabase accepts base URL with /rest/v1 suffix already", async () => {
  let seenUrl = null;
  const restore = installFetchMock(async (url) => {
    seenUrl = url;
    return { status: 200, body: [{ id: "x" }] };
  });
  try {
    await supabaseBackend.probeTable("https://xyz.supabase.co/rest/v1", "posts", {
      token: "t",
      anonKey: "a"
    });
    assert.ok(!seenUrl.includes("/rest/v1/rest/v1"), `double-prefix in ${seenUrl}`);
  } finally { restore(); }
});

test("supabase.writeProbe sends POST with Prefer header", async () => {
  let seen = null;
  const restore = installFetchMock(async (url, init) => {
    seen = { url, init };
    return { status: 201, body: [{ id: "new-row", owner_id: "user-B" }] };
  });
  try {
    const r = await supabaseBackend.writeProbe("https://xyz.supabase.co", "comments",
      { owner_id: "user-B", body: "[WRITE-TEST-ARTIFACT]" }, { token: "tokA", anonKey: "a" });
    assert.equal(r.ok, true);
    assert.equal(seen.init.method, "POST");
    assert.equal(seen.init.headers["Prefer"], "return=representation");
    assert.equal(seen.init.headers["Content-Type"], "application/json");
  } finally { restore(); }
});
