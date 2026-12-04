import type { AuditResult } from "./types";

/**
 * Narrow a whole-site AuditResult to one project page: that page's scores, findings, checks and fixes only.
 * Returns null if the page isn't in the result (e.g. it was added after the audit ran).
 */
export function scopeToPage(result: AuditResult, slug: string): AuditResult | null {
  const page = result.pages.find((p) => p.slug === slug);
  if (!page) return null;
  const findings = result.findings.filter((f) => f.slug === slug);
  const checks = page.checks.filter((c) => c.status !== "n/a");
  const sev = (s: string) => findings.filter((f) => f.severity === s).length;
  return {
    ...result,
    scores: { ...page.scores },
    counts: {
      errors: sev("error"), warnings: sev("warning"), tips: sev("info"),
      passed: checks.filter((c) => c.status === "pass").length,
      failedChecks: checks.filter((c) => c.status === "fail" || c.status === "warn").length,
    },
    summary: result.summary
      ? {
          headline: page.clientView ?? result.summary.headline,
          strongest: [],
          weakest: [],
          topFixes: result.summary.topFixes.filter((f) => f.slug === slug),
        }
      : null,
    pages: [page],
    site: { checks: [] },
    findings,
  };
}
