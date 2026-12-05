import { withAuth, jsonBody } from "@/lib/audit/http";
import { auditSitePage, originOf, targetUid } from "@/lib/audit/run";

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
