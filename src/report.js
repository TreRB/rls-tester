// report.js — format findings for humans and machines.

import chalk from "chalk";

export const SEVERITY_ORDER = ["info", "low", "medium", "high", "critical"];

export function severityRank(s) {
  const idx = SEVERITY_ORDER.indexOf(String(s).toLowerCase());
  return idx === -1 ? 0 : idx;
}

export function shouldFail(findings, threshold) {
  if (!threshold) return false;
  const min = severityRank(threshold);
  return findings.some((f) => severityRank(f.severity) >= min);
}

function sevColor(sev) {
  switch (String(sev).toLowerCase()) {
    case "critical": return chalk.bgRed.white.bold(` CRITICAL `);
    case "high":     return chalk.red.bold(`[HIGH]    `);
    case "medium":   return chalk.yellow.bold(`[MEDIUM]  `);
    case "low":      return chalk.blue(`[LOW]     `);
    case "info":     return chalk.gray(`[INFO]    `);
    default:         return chalk.gray(`[${sev}]`);
  }
}

function sevTag(sev) {
  return `[${String(sev).toUpperCase()}]`.padEnd(12);
}

export function renderHuman(result) {
  const lines = [];
  const { target, backend, steps, findings } = result;
  lines.push("");
  lines.push(chalk.bold.cyan("RLS TESTER") + "  " + chalk.gray("target: ") + target + "  " + chalk.gray("backend: ") + (backend || "unknown"));
  lines.push("");

  for (const step of steps) {
    lines.push(chalk.bold(`  ${step.name}`));
    for (const line of step.lines || []) {
      lines.push("    " + line);
    }
    lines.push("");
  }

  if (findings.length === 0) {
    lines.push(chalk.green("  No findings. Tenant isolation appears to hold across probed tables."));
    lines.push("");
  } else {
    lines.push(chalk.bold(`  Findings (${findings.length}):`));
    lines.push("");
    for (const f of findings) {
      lines.push(`    ${sevColor(f.severity)} ${chalk.bold(f.target)}: ${f.title}`);
      if (f.evidence) lines.push(`                ${chalk.gray("Evidence:")} ${f.evidence}`);
      if (f.fix)      lines.push(`                ${chalk.gray("Fix:     ")} ${f.fix}`);
      lines.push("");
    }
  }

  // Summary
  const counts = {};
  for (const f of findings) {
    const s = String(f.severity).toLowerCase();
    counts[s] = (counts[s] || 0) + 1;
  }
  const summaryParts = SEVERITY_ORDER.slice().reverse()
    .filter((s) => counts[s])
    .map((s) => `${counts[s]} ${s.toUpperCase()}`);
  lines.push(chalk.bold("  Summary"));
  lines.push("    " + (summaryParts.length ? summaryParts.join(", ") : "no findings"));
  lines.push("  Docs: https://valtikstudios.com/blog/supabase-rls-bypass");
  lines.push("");
  return lines.join("\n");
}

export function renderJSON(result) {
  return JSON.stringify(result, null, 2);
}

/**
 * Create a finding object in the canonical shape.
 */
export function finding({ severity, target, title, evidence, fix, data }) {
  return {
    severity,
    target,
    title,
    evidence: evidence || null,
    fix: fix || null,
    data: data || null
  };
}

// Export the plain [SEVERITY] tag format too (matches spec sample output).
export { sevTag };
