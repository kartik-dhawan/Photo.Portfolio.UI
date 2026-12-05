import { withAuth, jsonBody } from "@/lib/audit/http";
import { AuditError, originOf, startAudit } from "@/lib/audit/run";
import { NotFoundError, resolvePageUrl } from "@/lib/audit/snapshot";

export const maxDuration = 60; // Vercel free plan: keep every request under ~60 s (site audits are split per page)

/**
 * POST /api/audit/url   body: { url: "https://<site>/<username>/<slug>", force?, aiRules? }
 * Resolves the public URL to (owner, page). The caller must own that page (or be a superAdmin);
 * otherwise 403, so nobody can audit someone else's page by pasting its URL.
 */
export const POST = withAuth(async (caller, request) => {
  const body = await jsonBody(request);
  if (typeof body.url !== "string") throw new AuditError("url is required", 400);
  let target;
  try {
    target = await resolvePageUrl(body.url);
  } catch (e) {
    if (e instanceof NotFoundError) throw new AuditError(e.message, 404);
    throw e;
  }
  const { status, body: out } = await startAudit(caller, {
    uid: target.uid, scope: "page", slug: target.slug, force: body.force === true, aiRules: body.aiRules !== false, origin: originOf(request),
  });
  return Response.json({ ...out, slug: target.slug }, { status });
});
