import { withAuth, jsonBody } from "@/lib/audit/http";
import { AuditError, auditSitePage, originOf, targetUid } from "@/lib/audit/run";
import { canEdit } from "@/lib/auth";
import { getSitePages } from "@/lib/audit/store";

export const maxDuration = 60; // one page per request: fits Vercel's free-plan limit

type Ctx = { params: Promise<{ runId: string; slug: string }> };

/** POST /api/audit/site/{runId}/pages/{slug}: audit one page of a whole-site run → { slug, status, scores } */
export async function POST(request: Request, ctx: Ctx) {
  const { runId, slug } = await ctx.params;
  return withAuth(async (caller, req) => {
    const body = await jsonBody(req);
    return Response.json(await auditSitePage(caller, targetUid(caller, req), runId, slug, originOf(req), body.aiRules !== false));
  })(request);
}

/**
 * GET /api/audit/site/{runId}/pages/{slug}: that page's stored result within a site run, available as soon as the
 * page finishes (before the whole run does). Used by review mode on pages opened from the live view.
 */
export async function GET(request: Request, ctx: Ctx) {
  const { runId, slug } = await ctx.params;
  return withAuth(async (caller, req) => {
    const uid = targetUid(caller, req);
    if (!canEdit(caller, uid)) throw new AuditError("You can only read your own audits", 403);
    // Stored under the owner's uid, so another user's run simply isn't found.
    const page = (await getSitePages(uid, runId)).find((p) => p.slug === slug && p.status === "done");
    if (!page?.resultJson) return Response.json({ error: "No result for this page yet" }, { status: 404 });
    return Response.json({ slug, result: JSON.parse(page.resultJson) });
  })(request);
}
