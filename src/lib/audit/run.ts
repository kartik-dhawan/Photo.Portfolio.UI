import { after } from "next/server";
import { randomUUID } from "node:crypto";
import type { AuthUser } from "@/lib/auth";
import { canEdit } from "@/lib/auth";
import { auditablePageSlugs, buildSnapshot, NotFoundError } from "./snapshot";
import { auditRunEnabledServer } from "./flags";
import { cachedPageRun, createRun, finishRun, getRun, getSitePages, runsInLastHour, saveSitePage, setLastSiteRun, type RunDoc } from "./store";

/**
 * Audits for ONE user's portfolio, shaped to fit short serverless request limits (Vercel free plan ≈ 60 s):
 *  • page ("Audit this project"): one auditor call (~10–30 s) in `after()`; the client polls the run.
 *  • site ("Start new audit"): SPLIT. startAudit creates the run and returns the page list; the client then calls
 *    auditSitePage once per page (each its own request), then finishSiteRun, which asks the auditor to combine
 *    the page results into the site summary. No single request does the whole site.
 *
 * Linking to the agent: this calls the portfolio-auditor service (AUDITOR_URL, POST /audit) with a shared
 * secret (AUDITOR_SECRET). The auditor never sees Firebase credentials; it only receives the snapshot.
 */

const MAX_RUNS_PER_HOUR = Number(process.env.AUDIT_MAX_RUNS_PER_HOUR ?? 20);

/** POST to the auditor service (shared secret). Throws with the auditor's message on failure. */
async function callAuditor(path: "/audit" | "/audit/summary", body: unknown, timeoutMs: number): Promise<{ scores?: RunDoc["scores"]; counts?: Record<string, number>; outcome?: string; version?: string; error?: string }> {
  const res = await fetch(`${process.env.AUDITOR_URL!.replace(/\/$/, "")}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${process.env.AUDITOR_SECRET}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out?.error ?? `auditor returned ${res.status}`);
  return out;
}

/** Each request must finish inside the platform limit (60 s on Vercel's free plan); leave headroom. */
const STEP_TIMEOUT_MS = 55_000;

export class AuditError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

export async function startAudit(
  caller: AuthUser,
  target: { uid: string; scope: "site" | "page"; slug?: string; force?: boolean; aiRules?: boolean; origin?: string },
): Promise<{ status: number; body: Record<string, unknown> }> {
  // Ownership: the uid comes from the verified token. Only the owner or a superAdmin may audit a portfolio.
  if (!canEdit(caller, target.uid)) throw new AuditError("You can only audit your own portfolio", 403);
  if (!auditRunEnabledServer()) throw new AuditError("Coming soon: starting new audits isn't available on this site yet", 503);
  if (!process.env.AUDITOR_URL || !process.env.AUDITOR_SECRET) throw new AuditError("Auditor is not configured", 503);

  let snapshot;
  try {
    snapshot = await buildSnapshot(target.uid, target.scope === "page" ? target.slug : undefined, target.origin);
  } catch (e) {
    if (e instanceof NotFoundError) throw new AuditError(e.message, 404);
    throw e;
  }

  // Cache: an unchanged page doesn't need a new (paid) audit.
  const pageUpdatedAt = target.scope === "page" ? ((snapshot.pages[0]?.updatedAt as string | undefined) ?? null) : null;
  if (target.scope === "page" && !target.force) {
    const hit = await cachedPageRun(target.uid, target.slug!, pageUpdatedAt);
    if (hit) return { status: 200, body: { runId: hit.runId, status: hit.status, cached: true, scores: hit.scores } };
  }

  if ((await runsInLastHour(target.uid)) >= MAX_RUNS_PER_HOUR) throw new AuditError("Too many audits in the last hour; try again later", 429);

  const runId = randomUUID();
  const pages = target.scope === "site" ? auditablePageSlugs(snapshot) : undefined;
  if (pages && !pages.length) throw new AuditError("No visible pages with content to audit", 404);
  const run: RunDoc = {
    runId, uid: target.uid, scope: target.scope, slug: target.slug ?? null, status: "running",
    requestedBy: caller.uid, createdAt: new Date().toISOString(), pageUpdatedAt, pages,
  };
  await createRun(run);

  // Whole site: the client drives one request per page, then /finish (see auditSitePage / finishSiteRun).
  if (target.scope === "site") {
    return { status: 202, body: { runId, status: "running", mode: "split", pages } };
  }

  after(async () => {
    try {
      const body = await callAuditor("/audit", { snapshot, scope: "page", page: target.slug, aiRules: target.aiRules ?? true }, STEP_TIMEOUT_MS);
      await finishRun(target.uid, runId, {
        status: "done", scores: body.scores, counts: body.counts, resultJson: JSON.stringify(body), resultVersion: body.version,
      });
    } catch (e) {
      await finishRun(target.uid, runId, { status: "failed", error: e instanceof Error ? e.message : String(e) });
    }
  });

  return { status: 202, body: { runId, status: "running", poll: `/api/audit/runs/${runId}` } };
}

const SITE_RUN_MAX_AGE_MS = 30 * 60 * 1000;

async function openSiteRun(caller: AuthUser, uid: string, runId: string): Promise<RunDoc> {
  if (!canEdit(caller, uid)) throw new AuditError("You can only audit your own portfolio", 403);
  if (!auditRunEnabledServer()) throw new AuditError("Coming soon: starting new audits isn't available on this site yet", 503);
  if (!process.env.AUDITOR_URL || !process.env.AUDITOR_SECRET) throw new AuditError("Auditor is not configured", 503);
  const run = await getRun(uid, runId); // runs live under the owner's uid, so another user's runId isn't found
  if (!run || run.scope !== "site") throw new AuditError("Run not found", 404);
  if (run.status !== "running") throw new AuditError(`This audit is already ${run.status}`, 409);
  if (Date.now() - Date.parse(run.createdAt) > SITE_RUN_MAX_AGE_MS) throw new AuditError("This audit expired; start a new one", 410);
  return run;
}

/** Split site run, step 2: audit ONE page of the run (its own request, ~10–30 s). Idempotent per page. */
export async function auditSitePage(caller: AuthUser, uid: string, runId: string, slug: string, origin?: string, aiRules = true) {
  const run = await openSiteRun(caller, uid, runId);
  if (!run.pages?.includes(slug)) throw new AuditError("That page isn't part of this audit", 400);
  const done = (await getSitePages(uid, runId)).find((p) => p.slug === slug && p.status === "done");
  if (done) return { slug, status: "done" as const, scores: done.scores, cached: true, result: done.resultJson ? JSON.parse(done.resultJson) : null };
  try {
    const snapshot = await buildSnapshot(uid, slug, origin);
    const body = await callAuditor("/audit", { snapshot, scope: "page", page: slug, aiRules }, STEP_TIMEOUT_MS);
    await saveSitePage(uid, runId, { slug, status: "done", finishedAt: new Date().toISOString(), scores: body.scores, outcome: body.outcome, resultJson: JSON.stringify(body) });
    // The full page result goes back too, so the UI can show this page while the rest are still running.
    return { slug, status: "done" as const, scores: body.scores, outcome: body.outcome, result: body };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    await saveSitePage(uid, runId, { slug, status: "failed", finishedAt: new Date().toISOString(), error });
    return { slug, status: "failed" as const, error };
  }
}

/** Split site run, step 3: combine the page results into the site result (auditor /audit/summary). */
export async function finishSiteRun(caller: AuthUser, uid: string, runId: string, origin?: string, aiRules = true) {
  await openSiteRun(caller, uid, runId);
  const pages = (await getSitePages(uid, runId)).filter((p) => p.status === "done" && p.resultJson);
  if (!pages.length) {
    await finishRun(uid, runId, { status: "failed", error: "No page could be audited" });
    throw new AuditError("No page could be audited", 502);
  }
  try {
    const snapshot = await buildSnapshot(uid, undefined, origin);
    const body = await callAuditor("/audit/summary", { snapshot, pages: pages.map((p) => JSON.parse(p.resultJson!)), aiRules }, STEP_TIMEOUT_MS);
    await finishRun(uid, runId, { status: "done", scores: body.scores, counts: body.counts, resultJson: JSON.stringify(body), resultVersion: body.version });
    await setLastSiteRun(uid, { runId, scores: body.scores }); // only whole-site audits become the "last audit"
    return { runId, status: "done" as const, scores: body.scores };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    await finishRun(uid, runId, { status: "failed", error });
    throw new AuditError(`Couldn't finish the audit: ${error}`, 502);
  }
}

/** Origin of the incoming request (http://localhost:3000, staging, production…), so links match the environment. */
export const originOf = (request: Request) => new URL(request.url).origin;

/** Which portfolio does this request target? Own by default; a superAdmin may pass ?userId=. */
export function targetUid(caller: AuthUser, request: Request): string {
  return new URL(request.url).searchParams.get("userId") ?? caller.uid;
}
