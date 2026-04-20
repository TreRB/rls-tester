import { test } from "node:test";
import assert from "node:assert/strict";
import autoBackend from "../src/backends/auto.js";
import { installFetchMock } from "./mock-fetch.js";

test("auto.detect identifies supabase by hostname", async () => {
  const restore = installFetchMock(async () => ({ status: 404, body: null }));
  try {
    const r = await autoBackend.detect("https://xyz.supabase.co");
    assert.equal(r.backend, "supabase");
  } finally { restore(); }
});

test("auto.detect identifies postgrest via OpenAPI at /rest/v1/", async () => {
  const restore = installFetchMock(async (url) => {
    if (url.endsWith("/rest/v1/")) {
      return { status: 200, body: { swagger: "2.0", definitions: {} } };
    }
    return { status: 404, body: null };
  });
  try {
    const r = await autoBackend.detect("https://api.example.com");
    assert.equal(r.backend, "supabase");
  } finally { restore(); }
});

test("auto.detect identifies hasura via introspection", async () => {
  const restore = installFetchMock(async (url) => {
    if (url.endsWith("/rest/v1/")) return { status: 404, body: null };
    if (url.endsWith("/v1/graphql")) {
      return { status: 200, body: { data: { __schema: { queryType: { name: "query_root" } } } } };
    }
    return { status: 404, body: null };
  });
  try {
    const r = await autoBackend.detect("https://api.example.com");
    assert.equal(r.backend, "hasura");
  } finally { restore(); }
});

test("auto.detect identifies pocketbase via /api/health", async () => {
  const restore = installFetchMock(async (url) => {
    if (url.endsWith("/rest/v1/")) return { status: 404, body: null };
    if (url.endsWith("/v1/graphql")) return { status: 404, body: null };
    if (url.endsWith("/api/health")) return { status: 200, body: { code: 200, message: "API is healthy." } };
    return { status: 404, body: null };
  });
  try {
    const r = await autoBackend.detect("https://pb.example.com");
    assert.equal(r.backend, "pocketbase");
  } finally { restore(); }
});

test("auto.detect returns null on unrecognized target", async () => {
  const restore = installFetchMock(async () => ({ status: 404, body: null }));
  try {
    const r = await autoBackend.detect("https://api.example.com");
    assert.equal(r.backend, null);
  } finally { restore(); }
});
