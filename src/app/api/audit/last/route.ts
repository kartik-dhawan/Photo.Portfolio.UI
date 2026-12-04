import { withAuth } from "@/lib/audit/http";
import { AuditError, targetUid } from "@/lib/audit/run";
import { canEdit } from "@/lib/auth";
import { getLastSiteRun, getRun } from "@/lib/audit/store";

/**
 * GET /api/audit/last           → { runId, at, scores } of the last WHOLE-SITE audit, or 404
 * GET /api/audit/last?full=1    → the same plus `result` (AuditResult)
 * Page audits never count as the last audit.
 */
export const GET = withAuth(async (caller, request) => {
  const uid = targetUid(caller, request);
  if (!canEdit(caller, uid)) throw new AuditError("You can only read your own audits", 403);
  const last = await getLastSiteRun(uid);
  if (!last) return Response.json({ error: "No whole-site audit yet" }, { status: 404 });
  if (new URL(request.url).searchParams.get("full") !== "1") return Response.json(last);
  const run = await getRun(uid, last.runId);
  return Response.json({ ...last, result: run?.resultJson ? JSON.parse(run.resultJson) : null });
});
