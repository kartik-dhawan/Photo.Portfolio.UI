import { withAuth } from "@/lib/audit/http";
import { AuditError, targetUid } from "@/lib/audit/run";
import { canEdit } from "@/lib/auth";
import { getRun } from "@/lib/audit/store";

/** GET /api/audit/runs/{runId}  → { status, scores, ..., result: AuditResult | null }. Poll until status !== "running". */
export async function GET(request: Request, ctx: { params: Promise<{ runId: string }> }) {
  const { runId } = await ctx.params;
  return withAuth(async (caller, req) => {
    const uid = targetUid(caller, req);
    if (!canEdit(caller, uid)) throw new AuditError("You can only read your own audits", 403);
    // Runs are stored under the owner's uid, so another user's runId simply isn't found here.
    const run = await getRun(uid, runId);
    if (!run) return Response.json({ error: "Run not found" }, { status: 404 });
    return Response.json({ ...run, resultJson: undefined, result: run.resultJson ? JSON.parse(run.resultJson) : null });
  })(request);
}
