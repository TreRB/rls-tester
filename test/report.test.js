import { test } from "node:test";
import assert from "node:assert/strict";
import { renderJSON, renderHuman, shouldFail, finding, severityRank } from "../src/report.js";

const sample = {
  target: "https://xyz.supabase.co",
  backend: "supabase",
  steps: [
    { name: "Step 1: Schema Discovery", lines: ["Tables found: profiles, posts"] }
  ],
  findings: [
    finding({
      severity: "critical",
      target: "comments",
      title: "cross-tenant read leak",
      evidence: "Row id=c-12 owned by tenant B returned in A's query",
      fix: "Add RLS USING (owner_id = auth.uid())"
    }),
    finding({
      severity: "high",
      target: "profiles",
      title: "some high issue"
    })
  ]
};

test("renderJSON is valid JSON round-trippable", () => {
  const s = renderJSON(sample);
  const parsed = JSON.parse(s);
  assert.equal(parsed.target, sample.target);
  assert.equal(parsed.findings.length, 2);
});

test("renderHuman contains target + findings", () => {
  const out = renderHuman(sample);
  assert.ok(out.includes("RLS TESTER"));
  assert.ok(out.includes("https://xyz.supabase.co"));
  assert.ok(out.includes("cross-tenant read leak"));
  assert.ok(out.includes("Step 1: Schema Discovery"));
  assert.ok(out.includes("Summary"));
});

test("shouldFail triggers above threshold", () => {
  assert.equal(shouldFail(sample.findings, "critical"), true);
  assert.equal(shouldFail(sample.findings, "high"), true);
  assert.equal(shouldFail(sample.findings, "medium"), true);
  assert.equal(shouldFail([finding({ severity: "low", target: "x", title: "x" })], "high"), false);
  assert.equal(shouldFail([], "critical"), false);
});

test("severityRank orders correctly", () => {
  assert.ok(severityRank("critical") > severityRank("high"));
  assert.ok(severityRank("high") > severityRank("medium"));
  assert.ok(severityRank("medium") > severityRank("low"));
  assert.ok(severityRank("low") > severityRank("info"));
});
