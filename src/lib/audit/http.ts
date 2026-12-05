import { verifyAuth, type AuthUser } from "@/lib/auth";
import { AuditError } from "./run";

/** Wraps an audit route: requires a valid Firebase ID token, maps AuditError to its HTTP status. */
export function withAuth(handler: (caller: AuthUser, request: Request) => Promise<Response>) {
  return async (request: Request) => {
    try {
      const caller = await verifyAuth(request);
      if (!caller) return Response.json({ error: "Unauthorized" }, { status: 401 });
      return await handler(caller, request);
    } catch (err) {
      if (err instanceof AuditError) return Response.json({ error: err.message }, { status: err.status });
      console.error("audit api error", err);
      return Response.json({ error: "Audit request failed" }, { status: 500 });
    }
  };
}

export async function jsonBody(request: Request): Promise<Record<string, unknown>> {
  try {
    return (await request.json()) ?? {};
  } catch {
    return {};
  }
}
