// fingerprint.js — detect ownership and PII columns in row data.
//
// Ownership columns tie a row to a tenant/user/org. If token A's query returns
// a row whose ownership column matches token B's identity, we have a cross-
// tenant leak.
//
// PII columns indicate that anon access to a table is a sensitive data leak
// even without cross-tenant context.

export const OWNERSHIP_COLUMNS = [
  "user_id",
  "userid",
  "tenant_id",
  "tenantid",
  "org_id",
  "orgid",
  "organization_id",
  "owner_id",
  "ownerid",
  "owner",
  "created_by",
  "createdby",
  "author_id",
  "authorid",
  "author",
  "user",
  "account_id",
  "accountid",
  "workspace_id",
  "workspaceid",
  "team_id",
  "teamid",
  "uid"
];

export const PII_COLUMNS = [
  "email",
  "email_address",
  "emailaddress",
  "phone",
  "phone_number",
  "phonenumber",
  "first_name",
  "firstname",
  "last_name",
  "lastname",
  "full_name",
  "fullname",
  "name",
  "address",
  "street",
  "city",
  "zip",
  "postal_code",
  "postalcode",
  "ssn",
  "social_security",
  "dob",
  "date_of_birth",
  "dateofbirth",
  "birthday",
  "credit_card",
  "creditcard",
  "cc_number",
  "bank_account",
  "iban",
  "tax_id",
  "taxid",
  "passport",
  "license",
  "drivers_license"
];

function normalize(key) {
  return String(key || "").toLowerCase().replace(/[-\s]/g, "_");
}

/**
 * Find the first ownership column present on a row.
 * Returns the original column name (not normalized) or null.
 */
export function findOwnershipColumn(row) {
  if (!row || typeof row !== "object") return null;
  const keys = Object.keys(row);
  for (const key of keys) {
    if (OWNERSHIP_COLUMNS.includes(normalize(key))) {
      return key;
    }
  }
  return null;
}

/**
 * Return all PII column names present on a row.
 */
export function findPIIColumns(row) {
  if (!row || typeof row !== "object") return [];
  const hits = [];
  for (const key of Object.keys(row)) {
    if (PII_COLUMNS.includes(normalize(key))) {
      hits.push(key);
    }
  }
  return hits;
}

/**
 * Given rows returned by tenant A's token, detect whether any belong to
 * tenant B based on a known tenant-B identity map
 * (e.g. { user_id: "user-B-uuid", org_id: "org-B-uuid" }).
 *
 * Returns an array of leak descriptors:
 *   [{ rowId, column, value }, ...]
 */
export function detectCrossTenantLeaks(rows, tenantBIdentity) {
  const leaks = [];
  if (!Array.isArray(rows) || rows.length === 0) return leaks;
  if (!tenantBIdentity || typeof tenantBIdentity !== "object") return leaks;

  const identityEntries = Object.entries(tenantBIdentity).map(([k, v]) => [
    normalize(k),
    v
  ]);

  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    for (const key of Object.keys(row)) {
      const norm = normalize(key);
      for (const [idKey, idVal] of identityEntries) {
        if (norm === idKey && row[key] === idVal && idVal != null) {
          leaks.push({
            rowId: row.id ?? row.uuid ?? row._id ?? null,
            column: key,
            value: idVal
          });
        }
      }
    }
  }
  return leaks;
}

/**
 * Infer a tenant's identity from a baseline set of rows by looking at
 * ownership column values that appear consistently.
 *
 * Returns an object like { user_id: "...", org_id: "..." } of the most
 * frequent value per ownership column.
 */
export function inferTenantIdentity(rows) {
  const identity = {};
  if (!Array.isArray(rows)) return identity;

  const counts = {};
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    for (const key of Object.keys(row)) {
      const norm = normalize(key);
      if (!OWNERSHIP_COLUMNS.includes(norm)) continue;
      const val = row[key];
      if (val == null) continue;
      counts[norm] = counts[norm] || {};
      counts[norm][val] = (counts[norm][val] || 0) + 1;
    }
  }

  for (const col of Object.keys(counts)) {
    const values = Object.entries(counts[col]).sort((a, b) => b[1] - a[1]);
    if (values.length > 0) {
      identity[col] = values[0][0];
    }
  }
  return identity;
}

/**
 * Determine whether a row set shows PII exposure.
 * Returns the PII columns detected on the first row, or [] if none.
 */
export function piiColumnsInRowSet(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  return findPIIColumns(rows[0]);
}
