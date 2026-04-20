import { test } from "node:test";
import assert from "node:assert/strict";
import { parseArgs, runProbe } from "../src/cli.js";

test("parseArgs parses all supported options", () => {
  const opts = parseArgs([
    "https://xyz.supabase.co",
    "--token-a", "a", "--token-b", "b", "--anon-key", "k",
    "--backend", "supabase",
    "--tables", "profiles,posts",
    "--write-tests", "--json",
    "--fail-on", "high",
    "--timeout", "15",
    "--delay-ms", "500"
  ]);
  assert.equal(opts.url, "https://xyz.supabase.co");
  assert.equal(opts.tokenA, "a");
  assert.equal(opts.tokenB, "b");
  assert.equal(opts.anonKey, "k");
  assert.equal(opts.backend, "supabase");
  assert.deepEqual(opts.tables, ["profiles", "posts"]);
  assert.equal(opts.writeTests, true);
  assert.equal(opts.json, true);
  assert.equal(opts.failOn, "high");
  assert.equal(opts.timeoutMs, 15000);
  assert.equal(opts.delayMs, 500);
});

test("parseArgs sets --help", () => {
  const opts = parseArgs(["--help"]);
  assert.equal(opts.help, true);
});

test("parseArgs throws on unknown flag", () => {
  assert.throws(() => parseArgs(["--bogus"]));
});

// End-to-end test with an injected mock backend that simulates a leak.
test("runProbe detects cross-tenant leak when A sees B's owner_id", async () => {
  const mockBackend = {
    name: "mock",
    async discover() {
      return { tables: [{ name: "comments", columns: [] }, { name: "invoices", columns: [] }] };
    },
    async probeTable(url, table, opts) {
      const token = opts.token;
      if (table === "comments") {
        if (token === "tokA") {
          // A's query leaks some of B's rows
          return { ok: true, status: 200, rows: [
            { id: "c-1", user_id: "user-A", body: "mine" },
            { id: "c-12", user_id: "user-B", body: "NOT MINE" }
          ], url: "" };
        }
        if (token === "tokB") {
          return { ok: true, status: 200, rows: [
            { id: "c-12", user_id: "user-B", body: "NOT MINE" }
          ], url: "" };
        }
        return { ok: true, status: 200, rows: [], url: "" }; // anon
      }
      if (table === "invoices") {
        return { ok: true, status: 200, rows: [], url: "" };
      }
      return { ok: false, status: 401, rows: [], url: "" };
    }
  };
  const result = await runProbe({
    opts: {
      url: "https://mock.test",
      tokenA: "tokA", tokenB: "tokB", anonKey: null,
      backend: "mock", tables: null,
      writeTests: false, json: false, failOn: null,
      timeoutMs: 1000, delayMs: 0
    },
    backend: mockBackend,
    backendName: "mock"
  });
  const leak = result.findings.find((f) => f.target === "comments");
  assert.ok(leak, "should report a leak on comments");
  assert.equal(leak.severity, "critical");
});

test("runProbe reports PII leak on anon-accessible table", async () => {
  const mockBackend = {
    name: "mock",
    async discover() { return { tables: [{ name: "profiles", columns: [] }] }; },
    async probeTable(url, table, opts) {
      if (opts.token == null) {
        // anon access wide open
        return { ok: true, status: 200, rows: [
          { id: "u1", email: "a@b.c", full_name: "Alice A" },
          { id: "u2", email: "c@d.e", full_name: "Bob B" }
        ], url: "" };
      }
      return { ok: true, status: 200, rows: [{ id: "u1", email: "a@b.c", full_name: "Alice A" }], url: "" };
    }
  };
  const result = await runProbe({
    opts: {
      url: "https://mock.test",
      tokenA: "tokA", tokenB: "tokB", anonKey: "anon",
      backend: "mock", tables: null,
      writeTests: false, json: false, failOn: null,
      timeoutMs: 1000, delayMs: 0
    },
    backend: mockBackend,
    backendName: "mock"
  });
  const pii = result.findings.find((f) => f.target === "profiles" && f.title.includes("PII"));
  assert.ok(pii, "should report PII leak");
  assert.equal(pii.severity, "critical");
});

test("runProbe writes no findings when isolation holds", async () => {
  const mockBackend = {
    name: "mock",
    async discover() { return { tables: [{ name: "widgets", columns: [] }] }; },
    async probeTable(url, table, opts) {
      if (opts.token === "tokA") return { ok: true, status: 200, rows: [{ id: 1, user_id: "user-A" }], url: "" };
      if (opts.token === "tokB") return { ok: true, status: 200, rows: [{ id: 2, user_id: "user-B" }], url: "" };
      return { ok: false, status: 401, rows: [], url: "" };
    }
  };
  const result = await runProbe({
    opts: {
      url: "https://mock.test",
      tokenA: "tokA", tokenB: "tokB", anonKey: "anon",
      backend: "mock", tables: null,
      writeTests: false, json: false, failOn: null,
      timeoutMs: 1000, delayMs: 0
    },
    backend: mockBackend,
    backendName: "mock"
  });
  assert.equal(result.findings.length, 0);
});
