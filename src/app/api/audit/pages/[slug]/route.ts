import { withAuth, jsonBody } from "@/lib/audit/http";
import { AuditError, originOf, startAudit, targetUid } from "@/lib/audit/run";
import { canEdit } from "@/lib/auth";
import { listRuns, getRun } from "@/lib/audit/store";

export const maxDuration = 60; // Vercel free plan: keep every request under ~60 s (site audits are split per page)

type Ctx = { params: Promise<{ slug: string }> };

/**
 * POST /api/audit/pages/{slug}  → audit one page of the caller's portfolio.
 *   200 { runId, status: "done", cached: true }  if the page hasn't changed since its last audit (send { force: true } to re-run)
 *   202 { runId, status: "running", poll }       otherwise
 */
export async function POST(request: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  return withAuth(async (caller, req) => {
    const body = await jsonBody(req);
    const { status, body: out } = await startAudit(caller, {
      uid: targetUid(caller, req), scope: "page", slug, force: body.force === true, aiRules: body.aiRules !== false, origin: originOf(req),
    });
    return Response.json(out, { status });
  })(request);
}

/** GET /api/audit/pages/{slug}  → latest finished audit of that page (full AuditResult), or 404. */
export async function GET(request: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  return withAuth(async (caller, req) => {
    const uid = targetUid(caller, req);
    if (!canEdit(caller, uid)) throw new AuditError("You can only read your own audits", 403);
    const latest = (await listRuns(uid, { slug, limit: 10 })).find((r) => r.status === "done");
    if (!latest) return Response.json({ error: "No finished audit for this page yet" }, { status: 404 });
    const run = await getRun(uid, latest.runId);
    return Response.json({ ...run, resultJson: undefined, result: run?.resultJson ? JSON.parse(run.resultJson) : null });
  })(request);
}
