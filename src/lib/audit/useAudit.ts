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
export interface LastAudit { runId: string; at: string; scores: AuditScores | null }

export function useAudit(asUser?: string) {
  const [running, setRunning] = useState<AuditJob | null>(null);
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

  /** Runs an audit and resolves with its result (or null on error; see `error`). */
  const start = useCallback(async (job: AuditJob): Promise<{ result: AuditResult; runId: string } | null> => {
    setError("");
    setRunning(job);
    startedAt.current = Date.now();
    setElapsed(0);
    try {
      const url = job.kind === "site" ? AUDIT_API_ROUTES.site(asUser) : AUDIT_API_ROUTES.page(job.slug, asUser);
      const started = await api(url, { method: "POST", body: JSON.stringify({}) });
      // An unchanged page comes back as a cached, already-finished run.
      const result = started.status === "done"
        ? ((await api(AUDIT_API_ROUTES.run(started.runId, asUser))) as AuditRun).result ?? null
        : await waitFor(started.runId);
      if (job.kind === "site") void refreshLast();
      return result ? { result, runId: started.runId as string } : null;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Audit failed");
      return null;
    } finally {
      setRunning(null); // always clear the spinner (setState after unmount is a harmless no-op)
    }
  }, [api, asUser, waitFor, refreshLast]);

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

  return { running, elapsed, error, setError, last, refreshLast, start, loadLast };
}
