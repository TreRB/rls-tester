import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import hasuraBackend from "../src/backends/hasura.js";
import { installFetchMock } from "./mock-fetch.js";

const fixtureSchema = JSON.parse(
  readFileSync(new NodeURL("./fixtures/hasura-schema.json", import.meta.url), "utf8")
);

test("hasura.discover pulls tables from query_root fields, excluding aggregates and by_pk", async () => {
  const restore = installFetchMock(async (url, init) => {
    assert.ok(url.endsWith("/v1/graphql"));
    assert.equal(init.method, "POST");
    return { status: 200, body: fixtureSchema };
  });
  try {
    const r = await hasuraBackend.discover("https://api.example.com");
    const names = r.tables.map((t) => t.name).sort();
    assert.deepEqual(names, ["posts", "profiles"]);
  } finally { restore(); }
});

test("hasura.probeTable returns rows from data[table]", async () => {
  const restore = installFetchMock(async () => ({
    status: 200,
    body: { data: { profiles: [{ __typename: "profiles", id: "p1" }] } }
  }));
  try {
    const r = await hasuraBackend.probeTable("https://api.example.com", "profiles", { token: "t" });
    assert.equal(r.ok, true);
    assert.equal(r.rows.length, 1);
  } finally { restore(); }
});

test("hasura.probeTable reports errors when graphql errors returned", async () => {
  const restore = installFetchMock(async () => ({
    status: 200,
    body: { errors: [{ message: "field 'secrets' not found in type: 'query_root'" }] }
  }));
  try {
    const r = await hasuraBackend.probeTable("https://api.example.com", "secrets", { token: "t" });
    assert.equal(r.ok, false);
    assert.equal(r.errors.length, 1);
  } finally { restore(); }
});

test("hasura.probeTable uses existing /v1/graphql suffix", async () => {
  let seenUrl = null;
  const restore = installFetchMock(async (url) => {
    seenUrl = url;
    return { status: 200, body: { data: { profiles: [] } } };
  });
  try {
    await hasuraBackend.probeTable("https://api.example.com/v1/graphql", "profiles", { token: "t" });
    assert.ok(!seenUrl.includes("/v1/graphql/v1/graphql"), `double-prefix in ${seenUrl}`);
  } finally { restore(); }
});
