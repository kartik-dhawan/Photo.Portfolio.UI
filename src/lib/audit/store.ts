import { Timestamp } from "firebase-admin/firestore";
import { getAdminDb } from "@/firebase/admin";

/**
 * Audit runs live at portfolio_audits/{uid}/runs/{runId}. Only server code (Admin SDK) touches them;
 * the API checks ownership before reading or writing. The full AuditResult is stored as a JSON string
 * (map keys like "16/9" and undefined values are awkward as Firestore fields).
 *
 * "Last audit" = the latest finished WHOLE-SITE run, tracked on the parent doc portfolio_audits/{uid}
 * (lastSiteRunId). Page audits are review-only: they never become the last audit, and carry an `expireAt`
 * so a Firestore TTL policy on that field can delete them after a day.
 */
const PAGE_RUN_TTL_MS = 24 * 60 * 60 * 1000;
/** Bump when the auditor's AuditResult format changes in a way the UI needs; older cached page runs are ignored. */
export const MIN_CACHED_RESULT_VERSION = "1.1";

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
  resultVersion?: string; // AuditResult version of resultJson (cache only reuses the current format)
  expireAt?: Timestamp; // page runs only (TTL)
  pages?: string[]; // site runs (split mode): the pages to audit, one request each
}

/** One page's result inside a split site run: portfolio_audits/{uid}/runs/{runId}/pages/{slug}. */
export interface SitePageDoc {
  slug: string;
  status: "done" | "failed";
  finishedAt: string;
  scores?: RunDoc["scores"];
  outcome?: string;
  error?: string;
  resultJson?: string;
}

const parent = (uid: string) => getAdminDb().collection("portfolio_audits").doc(uid);
const runs = (uid: string) => parent(uid).collection("runs");

export async function createRun(doc: RunDoc) {
  const expireAt = doc.scope === "page" ? Timestamp.fromMillis(Date.now() + PAGE_RUN_TTL_MS) : undefined;
  await runs(doc.uid).doc(doc.runId).set(stripUndefined({ ...doc, expireAt }));
}

const sitePages = (uid: string, runId: string) => runs(uid).doc(runId).collection("pages");

export async function saveSitePage(uid: string, runId: string, doc: SitePageDoc) {
  await sitePages(uid, runId).doc(doc.slug).set(stripUndefined(doc));
}

export async function getSitePages(uid: string, runId: string): Promise<SitePageDoc[]> {
  const snap = await sitePages(uid, runId).get();
  return snap.docs.map((d) => d.data() as SitePageDoc);
}

/** Called when a whole-site run finishes successfully: it becomes the user's "last audit". */
export async function setLastSiteRun(uid: string, run: Pick<RunDoc, "runId" | "scores">) {
  await parent(uid).set({ lastSiteRunId: run.runId, lastSiteRunAt: new Date().toISOString(), lastSiteScores: run.scores ?? null }, { merge: true });
}

/**
 * The user's last whole-site audit (summary + id), or null. Normally one read of the pointer; if there is no
 * pointer yet (runs from before it existed), fall back to the newest finished site run and backfill the pointer.
 */
export async function getLastSiteRun(uid: string): Promise<{ runId: string; at: string; scores: RunDoc["scores"] | null } | null> {
  const d = await parent(uid).get();
  const data = d.data();
  if (data?.lastSiteRunId) return { runId: data.lastSiteRunId, at: data.lastSiteRunAt, scores: data.lastSiteScores ?? null };

  // Equality-only filters: no composite index needed; sort in memory.
  const snap = await runs(uid).where("scope", "==", "site").where("status", "==", "done").get();
  const newest = snap.docs
    .map((x) => x.data() as RunDoc)
    .sort((a, b) => (b.finishedAt ?? b.createdAt).localeCompare(a.finishedAt ?? a.createdAt))[0];
  if (!newest) return null;
  const at = newest.finishedAt ?? newest.createdAt;
  await parent(uid).set({ lastSiteRunId: newest.runId, lastSiteRunAt: at, lastSiteScores: newest.scores ?? null }, { merge: true });
  return { runId: newest.runId, at, scores: newest.scores ?? null };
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
      delete run.expireAt;
      return run;
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, limit);
}

/** Latest finished audit of a page whose content hasn't changed since (cache hit). */
export async function cachedPageRun(uid: string, slug: string, pageUpdatedAt: string | null): Promise<RunDoc | null> {
  if (!pageUpdatedAt) return null;
  const snap = await runs(uid).where("slug", "==", slug).where("pageUpdatedAt", "==", pageUpdatedAt).where("status", "==", "done").get();
  // Only reuse results in the current format (e.g. 1.1 added photo/video thumbnails to findings).
  const hit = snap.docs.map((d) => d.data() as RunDoc).find((r) => r.resultVersion === MIN_CACHED_RESULT_VERSION);
  return hit ?? null;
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
