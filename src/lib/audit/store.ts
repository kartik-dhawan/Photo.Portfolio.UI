import { getAdminDb } from "@/firebase/admin";

/**
 * Audit runs live at portfolio_audits/{uid}/runs/{runId}. Only server code (Admin SDK) touches them;
 * the API checks ownership before reading or writing. The full AuditResult is stored as a JSON string
 * (map keys like "16/9" and undefined values are awkward as Firestore fields).
 */

export type RunStatus = "running" | "done" | "failed";

export interface RunDoc {
  runId: string;
  uid: string;
  scope: "site" | "page";
  slug: string | null;
  status: RunStatus;
  requestedBy: string; // uid of the caller (owner, or a superAdmin)
  createdAt: string;
  finishedAt?: string;
  pageUpdatedAt?: string | null; // for page scope: the page's updatedAt when audited (cache key)
  scores?: { rules: number; experience: number; client: number | null };
  counts?: Record<string, number>;
  error?: string;
  resultJson?: string;
}

const runs = (uid: string) => getAdminDb().collection("portfolio_audits").doc(uid).collection("runs");

export async function createRun(doc: RunDoc) {
  await runs(doc.uid).doc(doc.runId).set(stripUndefined(doc));
}

export async function finishRun(uid: string, runId: string, patch: Partial<RunDoc>) {
  await runs(uid).doc(runId).update(stripUndefined({ ...patch, finishedAt: new Date().toISOString() }));
}

export async function getRun(uid: string, runId: string): Promise<RunDoc | null> {
  const d = await runs(uid).doc(runId).get();
  return d.exists ? (d.data() as RunDoc) : null;
}

/** Recent runs (newest first), optionally for one page. Summaries only; no full result. */
export async function listRuns(uid: string, opts: { slug?: string; limit?: number } = {}) {
  const limit = Math.min(Math.max(1, opts.limit ?? 20), 50);
  // slug filter + date order would need a composite index; filter in the query, sort here instead.
  const snap = opts.slug
    ? await runs(uid).where("slug", "==", opts.slug).get()
    : await runs(uid).orderBy("createdAt", "desc").limit(limit).get();
  return snap.docs
    .map((d) => {
      const run = { ...(d.data() as RunDoc) };
      delete run.resultJson;
      return run;
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, limit);
}

/** Latest finished audit of a page whose content hasn't changed since (cache hit). */
export async function cachedPageRun(uid: string, slug: string, pageUpdatedAt: string | null): Promise<RunDoc | null> {
  if (!pageUpdatedAt) return null;
  const snap = await runs(uid).where("slug", "==", slug).where("pageUpdatedAt", "==", pageUpdatedAt).where("status", "==", "done").limit(1).get();
  return snap.empty ? null : (snap.docs[0].data() as RunDoc);
}

/** Audits started by this caller in the last hour (rate limit). */
export async function runsInLastHour(uid: string): Promise<number> {
  const since = new Date(Date.now() - 3600_000).toISOString();
  const snap = await runs(uid).where("createdAt", ">=", since).count().get();
  return snap.data().count;
}

function stripUndefined<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}
