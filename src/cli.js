#!/usr/bin/env node
// valtik-rls-tester — black-box row-level-security tester for managed BaaS.

import chalk from "chalk";
import supabaseBackend from "./backends/supabase.js";
import postgrestBackend from "./backends/postgrest.js";
import hasuraBackend from "./backends/hasura.js";
import pocketbaseBackend from "./backends/pocketbase.js";
import autoBackend from "./backends/auto.js";
import {
  findOwnershipColumn,
  findPIIColumns,
  inferTenantIdentity,
  detectCrossTenantLeaks,
  piiColumnsInRowSet,
  OWNERSHIP_COLUMNS,
  PII_COLUMNS
} from "./fingerprint.js";
import { sleep } from "./http.js";
import { renderHuman, renderJSON, shouldFail, finding, SEVERITY_ORDER } from "./report.js";

const VERSION = "0.1.0";

const HELP_TEXT = `Usage: valtik-rls-tester <backend-url> [options]

Black-box test that Row-Level Security is enforced between
tenants on a managed BaaS target. Supports Supabase,
PostgREST, Hasura, and PocketBase.

Arguments:
  backend-url    The BaaS REST/GraphQL root (e.g., https://xyz.supabase.co)

Options:
  --token-a <jwt>        Token for tenant A
  --token-b <jwt>        Token for tenant B
  --anon-key <key>       Anon/public API key (for unauthenticated probes)
  --backend <type>       supabase | postgrest | hasura | pocketbase | auto
  --tables <list>        Limit to specific table/collection names (comma-sep)
  --write-tests          Also attempt cross-tenant write probes
                         (DEFAULT OFF — changes data)
  --json                 Machine-readable output
  --fail-on <level>      Exit non-zero on severity >= (info|low|medium|high|critical)
  --timeout <s>          Per-request timeout (default 10)
  --delay-ms <n>         Delay between requests in ms (default 200)
  --admin-secret <s>     (Hasura) x-hasura-admin-secret for discovery only
  --version              Print version and exit
  --help                 Show this help

Examples:
  $ npx valtik-rls-tester https://xyz.supabase.co \\
      --token-a eyJ... --token-b eyJ... --anon-key eyJ...
  $ npx valtik-rls-tester https://api.example.com/v1/graphql \\
      --backend hasura --token-a eyJ... --token-b eyJ...

DISCLAIMER: you must have authorization to test the target. --write-tests
modifies data on the target — use only on systems you own or are explicitly
authorized to test.
`;

export function parseArgs(argv) {
  const opts = {
    url: null,
    tokenA: null,
    tokenB: null,
    anonKey: null,
    backend: "auto",
    tables: null,
    writeTests: false,
    json: false,
    failOn: null,
    timeoutMs: 10000,
    delayMs: 200,
    adminSecret: null,
    help: false,
    version: false
  };
  const args = argv.slice();
  while (args.length) {
    const a = args.shift();
    switch (a) {
      case "--help": case "-h": opts.help = true; break;
      case "--version": case "-v": opts.version = true; break;
      case "--token-a": opts.tokenA = args.shift(); break;
      case "--token-b": opts.tokenB = args.shift(); break;
      case "--anon-key": opts.anonKey = args.shift(); break;
      case "--backend": opts.backend = args.shift(); break;
      case "--tables": opts.tables = (args.shift() || "").split(",").map((s) => s.trim()).filter(Boolean); break;
      case "--write-tests": opts.writeTests = true; break;
      case "--json": opts.json = true; break;
      case "--fail-on": opts.failOn = args.shift(); break;
      case "--timeout": opts.timeoutMs = Math.floor(Number(args.shift() || "10") * 1000); break;
      case "--delay-ms": opts.delayMs = Math.floor(Number(args.shift() || "200")); break;
      case "--admin-secret": opts.adminSecret = args.shift(); break;
      default:
        if (!a.startsWith("-") && !opts.url) {
          opts.url = a;
        } else {
          throw new Error(`unknown argument: ${a}`);
        }
    }
  }
  return opts;
}

function pickBackend(name) {
  switch (name) {
    case "supabase":   return supabaseBackend;
    case "postgrest":  return postgrestBackend;
    case "hasura":     return hasuraBackend;
    case "pocketbase": return pocketbaseBackend;
    default: return null;
  }
}

function commonBackendOpts(opts, token) {
  return {
    token,
    anonKey: opts.anonKey,
    adminSecret: opts.adminSecret,
    timeoutMs: opts.timeoutMs
  };
}

async function countdown(seconds, { silent = false } = {}) {
  if (silent) return;
  for (let i = seconds; i > 0; i--) {
    process.stderr.write(chalk.yellow(`\r  WRITE-TESTS will modify target data. Starting in ${i}s — Ctrl+C to abort. `));
    await sleep(1000);
  }
  process.stderr.write("\n");
}

function tableList(tables, filter) {
  if (!filter || filter.length === 0) return tables;
  const set = new Set(filter);
  return tables.filter((t) => set.has(t.name));
}

/**
 * Run the full RLS probe flow.
 * Exposed for tests — takes an injected backend (so tests don't hit the net).
 */
export async function runProbe({ opts, backend, backendName }) {
  const steps = [];
  const findings = [];

  // Step 1: discovery
  const discovery = await backend.discover(opts.url, commonBackendOpts(opts, opts.tokenA || opts.anonKey));
  let tables = discovery.tables || [];
  const originalCount = tables.length;
  tables = tableList(tables, opts.tables);
  steps.push({
    name: "Step 1: Schema Discovery",
    lines: [
      tables.length
        ? `Tables found: ${tables.map((t) => t.name).join(", ")}`
        : `No tables found via discovery. Backend may require admin credentials or the introspection endpoint is closed.`
    ].concat(opts.tables && originalCount !== tables.length
      ? [`(filtered ${originalCount} -> ${tables.length} via --tables)`] : [])
  });

  // Helper to run a probe across tables and enforce rate-limit.
  const probeWith = async (token, label) => {
    const results = {};
    const lines = [];
    for (const t of tables) {
      const r = await backend.probeTable(opts.url, t.name, {
        ...commonBackendOpts(opts, token),
        limit: 5
      });
      results[t.name] = r;
      let lineDetail;
      if (r.ok) {
        lineDetail = `${r.rows.length} row${r.rows.length === 1 ? "" : "s"}`;
      } else {
        lineDetail = chalk.gray(`blocked (HTTP ${r.status}${r.error ? ` ${r.error}` : ""})`);
      }
      lines.push(`${t.name.padEnd(22)} ${lineDetail}`);
      if (opts.delayMs) await sleep(opts.delayMs);
    }
    return { results, lines, label };
  };

  // Step 2: baseline tenant A
  let aBaseline = { results: {}, lines: ["(no token)"] };
  if (opts.tokenA) {
    aBaseline = await probeWith(opts.tokenA, "A");
    steps.push({ name: "Step 2: Tenant A Baseline", lines: aBaseline.lines });
  } else {
    steps.push({ name: "Step 2: Tenant A Baseline", lines: ["(--token-a not provided, skipping)"] });
  }

  // Step 3: baseline tenant B
  let bBaseline = { results: {}, lines: ["(no token)"] };
  if (opts.tokenB) {
    bBaseline = await probeWith(opts.tokenB, "B");
    steps.push({ name: "Step 3: Tenant B Baseline", lines: bBaseline.lines });
  } else {
    steps.push({ name: "Step 3: Tenant B Baseline", lines: ["(--token-b not provided, skipping)"] });
  }

  // Step 4: isolation probe — does A see B's data?
  const isolationLines = [];
  const identityB = inferTenantIdentity(
    Object.values(bBaseline.results).flatMap((r) => r.rows || [])
  );
  const identityA = inferTenantIdentity(
    Object.values(aBaseline.results).flatMap((r) => r.rows || [])
  );
  if (opts.tokenA && opts.tokenB) {
    for (const t of tables) {
      const aRows = aBaseline.results[t.name]?.rows || [];
      const bRows = bBaseline.results[t.name]?.rows || [];
      if (aRows.length === 0 && bRows.length === 0) {
        isolationLines.push(`${t.name.padEnd(22)} OK (both tenants empty)`);
        continue;
      }
      // Compare IDs across A/B tokens — if A's rows contain B's known row IDs
      // (by id) that's a clear leak.
      const bIds = new Set(bRows.map((r) => r?.id).filter((x) => x != null));
      const aIds = new Set(aRows.map((r) => r?.id).filter((x) => x != null));
      const sharedIds = [...aIds].filter((id) => bIds.has(id));

      // Detect ownership-column leaks in A's result set.
      const leaksByOwnership = Object.keys(identityB).length
        ? detectCrossTenantLeaks(aRows, identityB)
        : [];

      if (sharedIds.length > 0 || leaksByOwnership.length > 0) {
        const count = Math.max(sharedIds.length, leaksByOwnership.length);
        isolationLines.push(
          chalk.red(`${t.name.padEnd(22)} LEAK: Tenant A reads ${count} of Tenant B's rows`)
        );
        const evidenceParts = [];
        if (sharedIds.length > 0) {
          evidenceParts.push(`Shared row IDs across A and B: ${sharedIds.slice(0, 3).join(", ")}`);
        }
        if (leaksByOwnership.length > 0) {
          const ex = leaksByOwnership[0];
          evidenceParts.push(`Row ${ex.rowId ?? "?"} in A's query has ${ex.column}=${ex.value} (tenant B's identity)`);
        }
        findings.push(finding({
          severity: "critical",
          target: t.name,
          title: "cross-tenant read leak",
          evidence: evidenceParts.join(". "),
          fix: `Add an RLS policy on "${t.name}" restricting rows to the authenticated principal (e.g., USING (owner_id = auth.uid())). Verify both tenants return only their own rows.`,
          data: { sharedIds, leaksByOwnership }
        }));
      } else {
        isolationLines.push(`${t.name.padEnd(22)} OK (tenant isolation holds)`);
      }
    }
  } else {
    isolationLines.push("skipped (need both --token-a and --token-b)");
  }
  steps.push({ name: "Step 4: Isolation Probe", lines: isolationLines });

  // Step 5: anon probe
  const anonLines = [];
  if (opts.anonKey || backendName === "pocketbase" || backendName === "hasura") {
    for (const t of tables) {
      const r = await backend.probeTable(opts.url, t.name, {
        ...commonBackendOpts(opts, null),
        limit: 5
      });
      if (!r.ok) {
        anonLines.push(`${t.name.padEnd(22)} anon blocked (HTTP ${r.status})`);
      } else {
        const piiCols = piiColumnsInRowSet(r.rows);
        if (r.rows.length > 0 && piiCols.length > 0) {
          anonLines.push(chalk.red(`${t.name.padEnd(22)} anon reads ${r.rows.length} rows (LEAK: PII columns exposed: ${piiCols.join(", ")})`));
          findings.push(finding({
            severity: "critical",
            target: t.name,
            title: `anon reads ${r.rows.length} PII row${r.rows.length === 1 ? "" : "s"}`,
            evidence: `Without auth, probe returned ${r.rows.length} rows including ${piiCols.join(" + ")} column${piiCols.length === 1 ? "" : "s"}. URL: ${r.url}`,
            fix: `Drop anon read access on "${t.name}". Enable RLS and require auth.uid() match.`,
            data: { piiCols, sampleCount: r.rows.length }
          }));
        } else if (r.rows.length > 0) {
          anonLines.push(chalk.yellow(`${t.name.padEnd(22)} anon reads ${r.rows.length} rows (no obvious PII, may still be sensitive)`));
          findings.push(finding({
            severity: "medium",
            target: t.name,
            title: `anon reads ${r.rows.length} rows`,
            evidence: `Without auth, probe returned ${r.rows.length} rows. Columns: ${Object.keys(r.rows[0] || {}).join(", ")}. URL: ${r.url}`,
            fix: `Verify anon access on "${t.name}" is intended. If not, drop anon SELECT and enable RLS.`,
            data: { sampleCount: r.rows.length }
          }));
        } else {
          anonLines.push(`${t.name.padEnd(22)} anon reads 0 rows (OK)`);
        }
      }
      if (opts.delayMs) await sleep(opts.delayMs);
    }
  } else {
    anonLines.push("(skipped — pass --anon-key to test anonymous access)");
  }
  steps.push({ name: "Step 5: Anon Probe", lines: anonLines });

  // Step 6: write-tests (optional, destructive)
  if (opts.writeTests && backend.writeProbe && opts.tokenA && Object.keys(identityB).length > 0) {
    const writeLines = [];
    // For each table where we inferred ownership, attempt to insert a row
    // owned by tenant B using tenant A's token.
    for (const t of tables) {
      const aRow = (aBaseline.results[t.name]?.rows || [])[0];
      if (!aRow) continue;
      const ownerCol = findOwnershipColumn(aRow);
      if (!ownerCol || !identityB[ownerCol.toLowerCase()]) continue;

      // Build a minimal clone of A's row with B's owner + a sentinel tag.
      const testRow = { ...aRow, [ownerCol]: identityB[ownerCol.toLowerCase()] };
      delete testRow.id;
      delete testRow.created_at;
      delete testRow.updated_at;
      if ("name" in testRow) testRow.name = "[WRITE-TEST-ARTIFACT] valtik-rls-tester";
      if ("title" in testRow) testRow.title = "[WRITE-TEST-ARTIFACT] valtik-rls-tester";

      const w = await backend.writeProbe(opts.url, t.name, testRow, commonBackendOpts(opts, opts.tokenA));
      if (w.ok) {
        writeLines.push(chalk.red(`${t.name.padEnd(22)} CRITICAL: tenant A can INSERT rows owned by tenant B`));
        findings.push(finding({
          severity: "critical",
          target: t.name,
          title: "tenant-impersonation via write",
          evidence: `POST with token A and ${ownerCol}=${identityB[ownerCol.toLowerCase()]} (tenant B's id) succeeded (HTTP ${w.status}).`,
          fix: `Add RLS INSERT policy: WITH CHECK (${ownerCol} = auth.uid()). Block cross-tenant writes.`,
          data: { insertedRow: w.body }
        }));
        // Best-effort cleanup
        if (backend.deleteProbe) {
          try {
            const inserted = Array.isArray(w.body) ? w.body[0] : w.body;
            if (backendName === "pocketbase" && inserted?.id) {
              await backend.deleteProbe(opts.url, t.name, inserted.id, commonBackendOpts(opts, opts.tokenA));
            } else if (inserted?.id) {
              await backend.deleteProbe(opts.url, t.name, "id", inserted.id, commonBackendOpts(opts, opts.tokenA));
            }
          } catch { /* ignore cleanup errors */ }
        }
      } else {
        writeLines.push(`${t.name.padEnd(22)} write blocked (HTTP ${w.status}) — OK`);
      }
      if (opts.delayMs) await sleep(opts.delayMs);
    }
    steps.push({
      name: "Step 6: Write Probe (cross-tenant insert)",
      lines: writeLines.length ? writeLines : ["(no tables with inferrable ownership to test)"]
    });
  }

  return {
    target: opts.url,
    backend: backendName,
    steps,
    findings,
    meta: {
      tool: "valtik-rls-tester",
      version: VERSION,
      timestamp: new Date().toISOString(),
      identityA,
      identityB
    }
  };
}

export async function main(argv) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    process.stderr.write(chalk.red(`Error: ${err.message}\n\n`));
    process.stderr.write(HELP_TEXT);
    return 2;
  }
  if (opts.help) {
    process.stdout.write(HELP_TEXT);
    return 0;
  }
  if (opts.version) {
    process.stdout.write(`valtik-rls-tester ${VERSION}\n`);
    return 0;
  }
  if (!opts.url) {
    process.stderr.write(chalk.red("Error: backend-url is required.\n\n"));
    process.stderr.write(HELP_TEXT);
    return 2;
  }

  // Auto-detect backend if needed
  let backendName = opts.backend;
  if (backendName === "auto") {
    const det = await autoBackend.detect(opts.url, {
      token: opts.tokenA,
      anonKey: opts.anonKey,
      timeoutMs: opts.timeoutMs
    });
    if (!det.backend) {
      process.stderr.write(chalk.red(`Error: could not auto-detect backend at ${opts.url}. Pass --backend explicitly.\n`));
      return 2;
    }
    backendName = det.backend;
  }
  const backend = pickBackend(backendName);
  if (!backend) {
    process.stderr.write(chalk.red(`Error: unsupported backend "${backendName}". Valid: supabase, postgrest, hasura, pocketbase, auto\n`));
    return 2;
  }

  if (opts.writeTests) {
    process.stderr.write(chalk.bgYellow.black.bold(" WARNING ") + chalk.yellow(" --write-tests will attempt INSERT operations on the target.\n"));
    process.stderr.write(chalk.yellow("  All inserted rows are tagged with [WRITE-TEST-ARTIFACT] and cleaned up on best-effort.\n"));
    process.stderr.write(chalk.yellow("  If cleanup fails you must manually delete them.\n"));
    await countdown(3);
  }

  const result = await runProbe({ opts, backend, backendName });

  if (opts.json) {
    process.stdout.write(renderJSON(result) + "\n");
  } else {
    process.stdout.write(renderHuman(result));
  }

  if (opts.failOn && shouldFail(result.findings, opts.failOn)) {
    return 1;
  }
  return 0;
}

// Run only when invoked as CLI, not when imported by tests.
const isMain = import.meta.url === `file://${process.argv[1]}` ||
  process.argv[1]?.endsWith("cli.js");
if (isMain) {
  main(process.argv.slice(2)).then((code) => {
    process.exit(code);
  }).catch((err) => {
    process.stderr.write(chalk.red(`Fatal: ${err?.stack || err}\n`));
    process.exit(2);
  });
}
