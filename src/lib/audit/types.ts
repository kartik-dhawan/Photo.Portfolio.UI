// Client-side shape of the auditor's AuditResult v1.0 (source of truth: portfolio-auditor/src/result.ts).
export type CheckStatus = "pass" | "fail" | "warn" | "tip" | "n/a";
export interface AuditCheck { ruleId: string; name: string; category: string; kind: "code" | "ai"; status: CheckStatus; description?: string }
export interface AuditFinding {
  id: string; ruleId: string; category: string; source: "code" | "ai"; severity: "error" | "warning" | "info";
  slug: string; target: string; message: string; suggestion?: string;
  /** v1.1+: the exact photo/video this finding is about (thumbnails, deep links). */
  media?: { url: string; kind: "image" | "video" | "youtube" | "instagram"; title: string | null; poster: string | null; blockId: string; index: number };
}
export interface AuditScores { rules: number; experience: number; client: number | null }
export interface AuditPage {
  slug: string; label: string; url: string | null; scores: AuditScores;
  verdict: "strong" | "ok" | "weak" | null; clientView: string | null;
  metrics: Record<string, unknown>; checks: AuditCheck[];
}
export interface AuditResult {
  version: string; runId: string; createdAt: string; outcome: string;
  input: { scope: "site" | "page"; page: string | null; model: string; aiRules: boolean; rulesActive: number };
  scores: AuditScores;
  counts: { errors: number; warnings: number; tips: number; passed: number; failedChecks: number };
  summary: { headline: string; strongest: string[]; weakest: string[]; topFixes: { slug: string; fix: string; why: string; ruleIds: string[] }[] } | null;
  pages: AuditPage[];
  site: { checks: AuditCheck[] };
  findings: AuditFinding[];
  usage: { ms: number; agentSteps: number; judgeCalls: number; toolCalls: number; tokensIn: number; tokensOut: number };
}
export interface AuditRun {
  runId: string; status: "running" | "done" | "failed"; createdAt: string; finishedAt?: string;
  scores?: AuditScores; error?: string; result?: AuditResult | null;
}
