import { withAuth } from "@/lib/audit/http";
import { AuditError, targetUid } from "@/lib/audit/run";
import { canEdit } from "@/lib/auth";
import { listRuns } from "@/lib/audit/store";

/** GET /api/audit/runs?slug=&limit=  → the caller's audit history (summaries: scores, counts, status). */
export const GET = withAuth(async (caller, request) => {
  const uid = targetUid(caller, request);
  if (!canEdit(caller, uid)) throw new AuditError("You can only read your own audits", 403);
  const q = new URL(request.url).searchParams;
  return Response.json(await listRuns(uid, { slug: q.get("slug") ?? undefined, limit: Number(q.get("limit") ?? 20) }));
});
