import { test } from "node:test";
import assert from "node:assert/strict";
import {
  findOwnershipColumn,
  findPIIColumns,
  detectCrossTenantLeaks,
  inferTenantIdentity,
  piiColumnsInRowSet,
  OWNERSHIP_COLUMNS,
  PII_COLUMNS
} from "../src/fingerprint.js";

test("findOwnershipColumn detects user_id", () => {
  assert.equal(findOwnershipColumn({ id: 1, user_id: "u-1" }), "user_id");
});

test("findOwnershipColumn detects owner_id and tenant_id variants", () => {
  assert.equal(findOwnershipColumn({ owner_id: "x" }), "owner_id");
  assert.equal(findOwnershipColumn({ tenant_id: "x" }), "tenant_id");
  assert.equal(findOwnershipColumn({ org_id: "x" }), "org_id");
  assert.equal(findOwnershipColumn({ created_by: "x" }), "created_by");
  assert.equal(findOwnershipColumn({ author: "x" }), "author");
});

test("findOwnershipColumn returns null when no ownership column", () => {
  assert.equal(findOwnershipColumn({ id: 1, body: "hello" }), null);
  assert.equal(findOwnershipColumn(null), null);
  assert.equal(findOwnershipColumn(undefined), null);
  assert.equal(findOwnershipColumn(42), null);
});

test("findOwnershipColumn is case and separator insensitive", () => {
  assert.equal(findOwnershipColumn({ UserId: "x" }), "UserId");
  assert.equal(findOwnershipColumn({ "user-id": "x" }), "user-id");
});

test("findPIIColumns detects email + phone", () => {
  const cols = findPIIColumns({ id: 1, email: "a@b.c", phone: "555", note: "ok" });
  assert.deepEqual(cols.sort(), ["email", "phone"].sort());
});

test("findPIIColumns handles address / ssn / dob", () => {
  const cols = findPIIColumns({ address: "...", ssn: "...", dob: "2000-01-01" });
  assert.deepEqual(cols.sort(), ["address", "dob", "ssn"]);
});

test("findPIIColumns empty on neutral row", () => {
  assert.deepEqual(findPIIColumns({ id: 1, slug: "foo" }), []);
});

test("detectCrossTenantLeaks finds rows owned by tenant B in A's result", () => {
  const rows = [
    { id: "c-1", user_id: "user-A" },
    { id: "c-12", user_id: "user-B" },
    { id: "c-13", user_id: "user-A" }
  ];
  const leaks = detectCrossTenantLeaks(rows, { user_id: "user-B" });
  assert.equal(leaks.length, 1);
  assert.equal(leaks[0].rowId, "c-12");
  assert.equal(leaks[0].column, "user_id");
  assert.equal(leaks[0].value, "user-B");
});

test("detectCrossTenantLeaks returns empty when isolation holds", () => {
  const rows = [
    { id: "c-1", user_id: "user-A" },
    { id: "c-2", user_id: "user-A" }
  ];
  const leaks = detectCrossTenantLeaks(rows, { user_id: "user-B" });
  assert.equal(leaks.length, 0);
});

test("detectCrossTenantLeaks matches on org_id / tenant_id too", () => {
  const rows = [{ id: "r1", org_id: "org-B" }];
  const leaks = detectCrossTenantLeaks(rows, { org_id: "org-B" });
  assert.equal(leaks.length, 1);
});

test("inferTenantIdentity picks most frequent ownership values", () => {
  const rows = [
    { user_id: "u1" },
    { user_id: "u1" },
    { user_id: "u1" },
    { user_id: "u2" }
  ];
  const ident = inferTenantIdentity(rows);
  assert.equal(ident.user_id, "u1");
});

test("inferTenantIdentity empty on empty input", () => {
  assert.deepEqual(inferTenantIdentity([]), {});
  assert.deepEqual(inferTenantIdentity(null), {});
});

test("piiColumnsInRowSet pulls from first row", () => {
  const rows = [{ email: "a@b.c", name: "x" }];
  const cols = piiColumnsInRowSet(rows);
  assert.ok(cols.includes("email"));
  assert.ok(cols.includes("name"));
});

test("constant arrays are non-empty", () => {
  assert.ok(OWNERSHIP_COLUMNS.length > 5);
  assert.ok(PII_COLUMNS.length > 5);
});
