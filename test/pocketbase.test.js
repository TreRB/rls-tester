import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import pocketbaseBackend from "../src/backends/pocketbase.js";
import { installFetchMock } from "./mock-fetch.js";

const fixtureCollections = JSON.parse(
  readFileSync(new NodeURL("./fixtures/pocketbase-collections.json", import.meta.url), "utf8")
);

test("pocketbase.discover parses collections + schema columns", async () => {
  const restore = installFetchMock(async (url) => {
    assert.ok(url.endsWith("/api/collections?perPage=500"));
    return { status: 200, body: fixtureCollections };
  });
  try {
    const r = await pocketbaseBackend.discover("https://pb.example.com");
    const names = r.tables.map((t) => t.name).sort();
    assert.deepEqual(names, ["comments", "posts", "profiles"]);
    const posts = r.tables.find((t) => t.name === "posts");
    assert.ok(posts.columns.includes("user"));
  } finally { restore(); }
});

test("pocketbase.probeTable fetches records endpoint", async () => {
  let seenUrl = null;
  const restore = installFetchMock(async (url, init) => {
    seenUrl = url;
    assert.equal(init.headers["Authorization"], "usertoken");
    return {
      status: 200,
      body: { items: [{ id: "rec1", user: "user-A", body: "hi" }] }
    };
  });
  try {
    const r = await pocketbaseBackend.probeTable("https://pb.example.com", "posts", { token: "usertoken" });
    assert.equal(r.rows.length, 1);
    assert.ok(seenUrl.includes("/api/collections/posts/records?perPage=5"));
  } finally { restore(); }
});

test("pocketbase.writeProbe sends JSON POST", async () => {
  let seen = null;
  const restore = installFetchMock(async (url, init) => {
    seen = { url, init };
    return { status: 200, body: { id: "new-id", user: "user-B" } };
  });
  try {
    const r = await pocketbaseBackend.writeProbe("https://pb.example.com", "comments",
      { user: "user-B", body: "[WRITE-TEST-ARTIFACT]" }, { token: "tokA" });
    assert.equal(r.ok, true);
    assert.equal(seen.init.method, "POST");
    assert.equal(seen.init.headers["Content-Type"], "application/json");
    assert.equal(JSON.parse(seen.init.body).user, "user-B");
  } finally { restore(); }
});
