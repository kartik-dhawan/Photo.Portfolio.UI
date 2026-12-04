"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAppSelector } from "@/store";
import { getAuthToken } from "@/store/auth";
import { useTenant } from "@/components/TenantProvider";
import { useModal } from "@/components/common/useModal";
import { AUDIT_API_ROUTES } from "@/routeConfig/apiRoutes";
import type { AuditResult, AuditRun } from "@/lib/audit/types";
import AuditReport from "./AuditReport";

const POLL_MS = 4000;
const MAX_WAIT_MS = 6 * 60 * 1000;

/**
 * "Audit portfolio" button for the home screen. Visible only when someone is logged in AND is looking at
 * their own portfolio (or is a superAdmin). The server enforces the same rule; this just hides the button.
 */
export default function AuditButton() {
  const { isAuthenticated, uid, role } = useAppSelector((s) => s.auth);
  const { userId: tenantUid } = useTenant();
  const [state, setState] = useState<"idle" | "starting" | "running" | "loading">("idle");
  const [error, setError] = useState("");
  const [result, setResult] = useState<AuditResult | null>(null);
  const [startedAt, setStartedAt] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [modal, renderModal] = useModal({ title: "Portfolio audit" });
  const cancelled = useRef(false);

  const isOwner = isAuthenticated && !!uid && (uid === tenantUid || role === "superAdmin");
  // A superAdmin viewing someone else's portfolio audits that portfolio; everyone else audits their own.
  const asUser = role === "superAdmin" && uid !== tenantUid ? tenantUid : undefined;

  useEffect(() => () => { cancelled.current = true; }, []);
  useEffect(() => {
    if (state !== "running") return;
    const t = setInterval(() => setElapsed(Math.round((Date.now() - startedAt) / 1000)), 1000);
    return () => clearInterval(t);
  }, [state, startedAt]);

  const api = useCallback(async (url: string, init?: RequestInit) => {
    const token = getAuthToken();
    const res = await fetch(url, { ...init, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body?.error ?? `Request failed (${res.status})`);
    return body;
  }, []);

  const show = useCallback((r: AuditResult) => {
    setResult(r);
    modal.open();
  }, [modal]);

  const poll = useCallback(async (runId: string) => {
    const t0 = Date.now();
    while (!cancelled.current && Date.now() - t0 < MAX_WAIT_MS) {
      await new Promise((r) => setTimeout(r, POLL_MS));
      const run: AuditRun = await api(AUDIT_API_ROUTES.run(runId, asUser));
      if (run.status === "done" && run.result) return run.result;
      if (run.status === "failed") throw new Error(run.error ?? "Audit failed");
    }
    throw new Error("The audit is taking longer than expected. Try “Last audit” in a minute.");
  }, [api, asUser]);

  const runAudit = async () => {
    setError("");
    setState("starting");
    try {
      const started = await api(AUDIT_API_ROUTES.site(asUser), { method: "POST", body: JSON.stringify({}) });
      setStartedAt(Date.now());
      setElapsed(0);
      setState("running");
      show(await poll(started.runId));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Audit failed");
    } finally {
      setState("idle");
    }
  };

  const openLast = async () => {
    setError("");
    if (result) return modal.open();
    setState("loading");
    try {
      const runs: AuditRun[] = await api(AUDIT_API_ROUTES.runs(asUser));
      const last = runs.find((r) => r.status === "done");
      if (!last) throw new Error("No finished audit yet. Run one first.");
      const run: AuditRun = await api(AUDIT_API_ROUTES.run(last.runId, asUser));
      if (!run.result) throw new Error("That audit has no result.");
      show(run.result);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the last audit");
    } finally {
      setState("idle");
    }
  };

  if (!isOwner) return null;
  const busy = state !== "idle";

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={runAudit} disabled={busy}
          className="rounded border border-zinc-700 bg-zinc-900/80 px-4 py-2 text-xs font-mono uppercase tracking-widest text-zinc-200 hover:border-zinc-500 disabled:opacity-50">
          {state === "starting" ? "Starting…" : state === "running" ? `Auditing… ${elapsed}s` : "Audit portfolio"}
        </button>
        <button type="button" onClick={openLast} disabled={busy}
          className="rounded border border-zinc-800 px-3 py-2 text-xs font-mono uppercase tracking-widest text-zinc-500 hover:text-zinc-300 disabled:opacity-50">
          {state === "loading" ? "Loading…" : "Last audit"}
        </button>
      </div>
      {state === "running" && (
        <p className="text-[11px] font-mono text-zinc-500">Checking every page against 65 rules and asking the AI editor. Usually 1–2 minutes.</p>
      )}
      {error && <p className="text-[11px] font-mono text-red-400">{error}</p>}
      {renderModal(result ? <AuditReport result={result} /> : null, { size: "xl" })}
    </div>
  );
}
