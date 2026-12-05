import { withAuth, jsonBody } from "@/lib/audit/http";
import { finishSiteRun, originOf, targetUid } from "@/lib/audit/run";

export const maxDuration = 60;

/** POST /api/audit/site/{runId}/finish: combine the page results into the site result (becomes the last audit). */
export async function POST(request: Request, ctx: { params: Promise<{ runId: string }> }) {
  const { runId } = await ctx.params;
  return withAuth(async (caller, req) => {
    const body = await jsonBody(req);
    return Response.json(await finishSiteRun(caller, targetUid(caller, req), runId, originOf(req), body.aiRules !== false));
  })(request);
}
