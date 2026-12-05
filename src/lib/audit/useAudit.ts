"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getAuthToken } from "@/store/auth";
import { AUDIT_API_ROUTES } from "@/routeConfig/apiRoutes";
import type { AuditResult, AuditRun, AuditScores } from "./types";

/** Audits never finish in under ~20 s, so don't ask early: first check at 15 s, then every 10 s, 15 s after a minute. */
function nextDelay(elapsedMs: number) {
  if (elapsedMs < 15_000) return 15_000 - elapsedMs;
  return elapsedMs < 60_000 ? 10_000 : 15_000;
}
const MAX_WAIT_MS = 6 * 60 * 1000;

export type AuditJob = { kind: "site" } | { kind: "page"; slug: string };
/** Live state of one page during a split whole-site audit (results appear as each page finishes). */
export interface LivePage { slug: string; status: "queued" | "running" | "done" | "failed"; result?: AuditResult; error?: string }
export interface LastAudit { runId: string; at: string; scores: AuditScores | null }

export function useAudit(asUser?: string) {
  const [running, setRunning] = useState<AuditJob | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number; failed: number } | null>(null); // site audits
  const [live, setLive] = useState<LivePage[] | null>(null); // site audits: per-page results as they arrive
  const [liveRunId, setLiveRunId] = useState<string | null>(null); // site audits: run id (for review-mode links)
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState("");
  const [last, setLast] = useState<LastAudit | null | undefined>(undefined); // undefined = not loaded yet
  const alive = useRef(true);
  const startedAt = useRef(0);

  // Set true on (re)mount too: React Strict Mode in dev mounts → unmounts → mounts, and a cleanup-only
  // effect would leave this false forever (polling would stop and the spinner would never clear).
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setElapsed(Math.round((Date.now() - startedAt.current) / 1000)), 1000);
    return () => clearInterval(t);
  }, [running]);

  const api = useCallback(async (url: string, init?: RequestInit) => {
    const token = getAuthToken();
    const res = await fetch(url, { ...init, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(body?.error ?? `Request failed (${res.status})`), { status: res.status });
    return body;
  }, []);

  const refreshLast = useCallback(async () => {
    try {
      setLast(await api(AUDIT_API_ROUTES.last(asUser)));
    } catch (e) {
      setLast((e as { status?: number }).status === 404 ? null : undefined);
    }
  }, [api, asUser]);

  const waitFor = useCallback(async (runId: string): Promise<AuditResult> => {
    const t0 = Date.now();
    while (Date.now() - t0 < MAX_WAIT_MS) {
      if (!alive.current) throw new Error("Stopped waiting (the widget was closed). Check “View last audit” or re-run.");
      await new Promise((r) => setTimeout(r, nextDelay(Date.now() - t0)));
      const run: AuditRun = await api(AUDIT_API_ROUTES.run(runId, asUser));
      if (run.status === "done" && run.result) return run.result;
      if (run.status === "failed") throw new Error(run.error ?? "Audit failed");
    }
    throw new Error("The audit is taking longer than expected. Check “View last audit” in a minute.");
  }, [api, asUser]);

  /**
   * Whole-site audit, split so every request stays short (Vercel free plan ≈ 60 s per request):
   * start → one request per page (2 at a time) → finish (site summary). Failed pages are skipped, not fatal.
   */
  const runSiteSplit = useCallback(async (): Promise<{ result: AuditResult; runId: string } | null> => {
    const started = await api(AUDIT_API_ROUTES.site(asUser), { method: "POST", body: JSON.stringify({}) });
    const runId = started.runId as string;
    setLiveRunId(runId);
    const pages: string[] = started.pages ?? [];
    let done = 0;
    let failed = 0;
    setProgress({ done, total: pages.length, failed });
    const update = (slug: string, patch: Partial<LivePage>) => setLive((cur) => (cur ?? []).map((p) => (p.slug === slug ? { ...p, ...patch } : p)));
    setLive(pages.map((slug) => ({ slug, status: "queued" })));
    const queue = [...pages];
    const worker = async () => {
      while (queue.length) {
        const slug = queue.shift()!;
        if (!alive.current) throw new Error("Stopped (the widget was closed). Start the audit again.");
        update(slug, { status: "running" });
        try {
          const r = await api(AUDIT_API_ROUTES.sitePage(runId, slug, asUser), { method: "POST", body: JSON.stringify({}) });
          if (r.status === "failed") { failed++; update(slug, { status: "failed", error: r.error }); }
          else update(slug, { status: "done", result: r.result ?? undefined });
        } catch (e) {
          failed++;
          update(slug, { status: "failed", error: e instanceof Error ? e.message : String(e) });
        }
        done++;
        setProgress({ done, total: pages.length, failed });
      }
    };
    await Promise.all([worker(), worker()]); // 2 at a time: kind to the free-tier Gemini quota
    if (failed === pages.length) throw new Error("No page could be audited. Is the auditor running?");
    await api(AUDIT_API_ROUTES.siteFinish(runId, asUser), { method: "POST", body: JSON.stringify({}) });
    const run: AuditRun = await api(AUDIT_API_ROUTES.run(runId, asUser));
    return run.result ? { result: run.result, runId } : null;
  }, [api, asUser]);

  /** Runs an audit and resolves with its result (or null on error; see `error`). */
  const start = useCallback(async (job: AuditJob): Promise<{ result: AuditResult; runId: string } | null> => {
    setError("");
    setRunning(job);
    startedAt.current = Date.now();
    setElapsed(0);
    try {
      if (job.kind === "site") {
        const site = await runSiteSplit();
        void refreshLast();
        return site;
      }
      const started = await api(AUDIT_API_ROUTES.page(job.slug, asUser), { method: "POST", body: JSON.stringify({}) });
      // An unchanged page comes back as a cached, already-finished run.
      const result = started.status === "done"
        ? ((await api(AUDIT_API_ROUTES.run(started.runId, asUser))) as AuditRun).result ?? null
        : await waitFor(started.runId);
      return result ? { result, runId: started.runId as string } : null;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Audit failed");
      return null;
    } finally {
      setRunning(null); // always clear the spinner (setState after unmount is a harmless no-op)
      setProgress(null);
      setLive(null);
      setLiveRunId(null);
    }
  }, [api, asUser, waitFor, refreshLast, runSiteSplit]);



  const loadLast = useCallback(async (): Promise<{ result: AuditResult; at: string; runId: string } | null> => {
    setError("");
    try {
      const body = await api(AUDIT_API_ROUTES.last(asUser, true));
      setLast({ runId: body.runId, at: body.at, scores: body.scores });
      if (!body.result) throw new Error("That audit has no result.");
      return { result: body.result as AuditResult, at: body.at as string, runId: body.runId as string };
    } catch (e) {
      setError((e as { status?: number }).status === 404 ? "No whole-site audit yet. Start one first." : e instanceof Error ? e.message : "Could not load the last audit");
      return null;
    }
  }, [api, asUser]);

  return { running, progress, live, liveRunId, elapsed, error, setError, last, refreshLast, start, loadLast };
}
