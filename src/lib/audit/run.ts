import { after } from "next/server";
import { randomUUID } from "node:crypto";
import type { AuthUser } from "@/lib/auth";
import { canEdit } from "@/lib/auth";
import { buildSnapshot, NotFoundError } from "./snapshot";
import { auditRunEnabledServer } from "./flags";
import { cachedPageRun, createRun, finishRun, runsInLastHour, setLastSiteRun, type RunDoc } from "./store";

/**
 * Starts an audit for ONE user's site or page and returns immediately; the audit itself runs in `after()`
 * (after the response is sent) and its result lands in portfolio_audits/{uid}/runs/{runId}.
 * The client polls GET /api/audit/runs/{runId}.
 *
 * Linking to the agent: this calls the portfolio-auditor service (AUDITOR_URL, POST /audit) with a shared
 * secret (AUDITOR_SECRET). The auditor never sees Firebase credentials; it only receives the snapshot.
 */

const MAX_RUNS_PER_HOUR = Number(process.env.AUDIT_MAX_RUNS_PER_HOUR ?? 20);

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
  const run: RunDoc = {
    runId, uid: target.uid, scope: target.scope, slug: target.slug ?? null, status: "running",
    requestedBy: caller.uid, createdAt: new Date().toISOString(), pageUpdatedAt,
  };
  await createRun(run);

  after(async () => {
    try {
      const res = await fetch(`${process.env.AUDITOR_URL!.replace(/\/$/, "")}/audit`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${process.env.AUDITOR_SECRET}` },
        body: JSON.stringify({ snapshot, scope: target.scope, page: target.slug, aiRules: target.aiRules ?? true }),
        signal: AbortSignal.timeout(280_000),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error ?? `auditor returned ${res.status}`);
      await finishRun(target.uid, runId, {
        status: "done", scores: body.scores, counts: body.counts, resultJson: JSON.stringify(body), resultVersion: body.version,
      });
      // Only whole-site audits become the "last audit"; page audits are one-off reviews.
      if (target.scope === "site") await setLastSiteRun(target.uid, { runId, scores: body.scores });
    } catch (e) {
      await finishRun(target.uid, runId, { status: "failed", error: e instanceof Error ? e.message : String(e) });
    }
  });

  return { status: 202, body: { runId, status: "running", poll: `/api/audit/runs/${runId}` } };
}

/** Origin of the incoming request (http://localhost:3000, staging, production…), so links match the environment. */
export const originOf = (request: Request) => new URL(request.url).origin;

/** Which portfolio does this request target? Own by default; a superAdmin may pass ?userId=. */
export function targetUid(caller: AuthUser, request: Request): string {
  return new URL(request.url).searchParams.get("userId") ?? caller.uid;
}
