import { withAuth, jsonBody } from "@/lib/audit/http";
import { originOf, startAudit, targetUid } from "@/lib/audit/run";

export const maxDuration = 60; // Vercel free plan: keep every request under ~60 s (site audits are split per page)

/** POST /api/audit/site  → 202 { runId, status: "running", poll }   body: { aiRules?: boolean } */
export const POST = withAuth(async (caller, request) => {
  const body = await jsonBody(request);
  const { status, body: out } = await startAudit(caller, { uid: targetUid(caller, request), scope: "site", aiRules: body.aiRules !== false, origin: originOf(request) });
  return Response.json(out, { status });
});
