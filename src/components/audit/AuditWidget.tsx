"use client";

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useAppSelector } from "@/store";
import { useTenant } from "@/components/TenantProvider";
import { useAudit } from "@/lib/audit/useAudit";
import type { AuditResult } from "@/lib/audit/types";
import AuditReport, { LiveSiteReport } from "./AuditReport";
import { scopeToPage } from "@/lib/audit/scope";
import { AUDIT_RUN_ENABLED_CLIENT } from "@/lib/audit/flags";

/**
 * Floating "AI Audit & review" widget (bottom-left, next to the sidebar). Rendered only for a logged-in owner
 * of the portfolio being viewed, or a superAdmin. The API enforces the same rule; this only hides the UI.
 *
 * Click → a small menu (start a whole-site audit · view last audit · audit this project). Opening results
 * expands the same panel smoothly into a large results view.
 */

const MENU_WIDTH = 296;
const RESERVED = new Set(["about", "settings", "sec"]);

/** Filled four-point sparkle + a small companion star, with a soft white→zinc gradient (Next.js-style glyph). */
function SparkleIcon({ className = "" }: { className?: string }) {
  const id = useId();
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <defs>
        <linearGradient id={`${id}-g`} x1="4" y1="4" x2="20" y2="21" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="1" stopColor="#a1a1aa" />
        </linearGradient>
      </defs>
      <path fill={`url(#${id}-g)`} d="M10.5 5.5c.55 4.6 2.9 7.35 8 8-5.1.65-7.45 3.4-8 8-.55-4.6-2.9-7.35-8-8 5.1-.65 7.45-3.4 8-8z" />
      <path fill={`url(#${id}-g)`} d="M18.75 2.25c.2 1.5.95 2.3 2.5 2.5-1.55.2-2.3 1-2.5 2.5-.2-1.5-.95-2.3-2.5-2.5 1.55-.2 2.3-1 2.5-2.5z" />
    </svg>
  );
}

/** Wraps a disabled row and shows a "Coming soon" tooltip on hover (disabled buttons get no hover events themselves). */
function ComingSoon({ show, children }: { show: boolean; children: React.ReactNode }) {
  if (!show) return <>{children}</>;
  return (
    <div className="group/soon relative">
      {children}
      <span className="pointer-events-none absolute right-2 top-1/2 z-10 -translate-y-1/2 rounded-md border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[11px] text-zinc-200 opacity-0 shadow-lg shadow-black/50 transition-opacity duration-150 group-hover/soon:opacity-100">
        Coming soon
      </span>
    </div>
  );
}

function Spinner() {
  return <span className="inline-block h-3 w-3 animate-spin rounded-full border border-zinc-600 border-t-zinc-200" aria-hidden />;
}

function shortDate(iso: string) {
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short" }) + " " + d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

// results: `result` is null while loading (panel is already expanded and shows a skeleton); `error` if loading failed.
/** Placeholder shaped like the report (score tiles, summary, page rows) while it loads. */
function ReportSkeleton() {
  const bar = "animate-pulse rounded-md bg-zinc-800/70";
  return (
    <div className="flex flex-col gap-7" aria-busy="true" aria-label="Loading audit">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="flex flex-col gap-2 rounded-xl border border-zinc-800 bg-zinc-900/50 px-4 py-3">
            <div className={`${bar} h-2.5 w-20`} />
            <div className={`${bar} h-8 w-16`} />
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-3 rounded-xl border border-zinc-800 bg-zinc-900/40 p-5">
        <div className={`${bar} h-4 w-4/5`} />
        <div className={`${bar} h-4 w-3/5`} />
        {[0, 1, 2].map((i) => <div key={i} className={`${bar} h-3 w-2/3`} />)}
      </div>
      <div className="flex flex-col gap-2.5">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="flex items-center gap-4 rounded-xl border border-zinc-800 bg-zinc-950/70 px-4 py-3.5">
            <div className={`${bar} h-6 w-8`} />
            <div className="flex flex-1 flex-col gap-1.5">
              <div className={`${bar} h-3.5 w-40`} />
              <div className={`${bar} h-2.5 w-28`} />
            </div>
            <div className={`${bar} h-10 w-10`} />
          </div>
        ))}
      </div>
    </div>
  );
}

// For "Last audit" on a project page: `full` keeps the whole-site result and `scope` says which one is shown.
type View =
  | { kind: "menu" }
  | { kind: "live" } // whole-site audit in progress: page results appear as they finish
  | { kind: "results"; title: string; note?: string; result: AuditResult | null; runId?: string; error?: string; full?: AuditResult; scope?: "project" | "site" };

export default function AuditWidget() {
  const { isAuthenticated, uid, role } = useAppSelector((s) => s.auth);
  const navItems = useAppSelector((s) => s.nav.items);
  const { userId: tenantUid, username: tenantUsername } = useTenant();
  const pathname = usePathname();

  const isOwner = isAuthenticated && !!uid && (uid === tenantUid || role === "superAdmin");
  const asUser = role === "superAdmin" && uid !== tenantUid ? tenantUid : undefined;
  const audit = useAudit(asUser);

  const [open, setOpen] = useState(false);
  const [hover, setHover] = useState(false);
  const [view, setView] = useState<View>({ kind: "menu" });
  const [menuHeight, setMenuHeight] = useState(0);
  const menuRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const lastAt = useRef(""); // date of the last audit shown (for the project/site toggle)

  // Is this a project page? Last path segment must be one of this portfolio's nav routes.
  const projectSlug = useMemo(() => {
    const segs = (pathname ?? "").split("/").filter(Boolean);
    if (!segs.length || segs.includes("sec")) return null;
    const slug = segs[segs.length - 1];
    if (RESERVED.has(slug) || slug === tenantUsername) return null;
    return navItems.some((n) => n.route === `/${slug}` && !n.isNotLink) ? slug : null;
  }, [pathname, navItems, tenantUsername]);
  const projectLabel = navItems.find((n) => n.route === `/${projectSlug}`)?.label;

  const { last, refreshLast } = audit;
  useEffect(() => {
    if (open && last === undefined) void refreshLast();
  }, [open, last, refreshLast]);

  // Track the menu's real height so the panel animates between explicit sizes (height: auto can't transition).
  // A ResizeObserver follows rows/messages appearing (progress text, errors, the project row).
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el || view.kind !== "menu") return;
    setMenuHeight(el.scrollHeight);
    const ro = new ResizeObserver(() => setMenuHeight(el.scrollHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [view.kind]);

  // Close on outside click / Escape.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  if (!isOwner) return null;

  const expanded = view.kind === "results" || view.kind === "live";
  const navLabels = Object.fromEntries(navItems.map((n) => [n.route.replace(/^\//, ""), String(n.label)]));
  const busy = !!audit.running;
  const canRun = AUDIT_RUN_ENABLED_CLIENT;

  // Open the live view right away; page cards fill in as each page finishes, then the full report replaces it.
  const runSite = async () => {
    setView({ kind: "live" });
    setOpen(true);
    const done = await audit.start({ kind: "site" });
    if (done) { setView({ kind: "results", title: "Whole-site audit", note: "Saved as your last audit", result: done.result, runId: done.runId }); setOpen(true); }
    else setView((v) => (v.kind === "live" ? { kind: "menu" } : v)); // error message shows in the menu
  };
  const runProject = async () => {
    if (!projectSlug) return;
    const done = await audit.start({ kind: "page", slug: projectSlug });
    if (done) { setView({ kind: "results", title: `Project review · ${projectLabel ?? projectSlug}`, note: "One-off review, not saved as your last audit", result: done.result, runId: done.runId }); setOpen(true); }
  };
  // Expand right away with a skeleton; fill in when the data arrives (no dead click while it loads).
  // On a project page, show only that project (toggle to the whole site in the header).
  const lastView = (full: AuditResult, at: string, runId: string, scope: "project" | "site"): View => {
    const scoped = scope === "project" && projectSlug ? scopeToPage(full, projectSlug) : full;
    const name = projectLabel ?? projectSlug;
    if (scope === "project" && !scoped) {
      return { kind: "results", title: `Last audit · ${name}`, note: shortDate(at), result: null, runId, full, scope,
        error: `“${name}” wasn't part of the last whole-site audit (it may be newer). Use “Audit this project”, or view the whole site.` };
    }
    return {
      kind: "results", title: scope === "project" ? `Last audit · ${name}` : "Last audit",
      note: `${scope === "project" ? "This project, from the whole-site audit" : "Whole site"} · ${shortDate(at)}`,
      result: scoped, runId, full, scope,
    };
  };
  // Expand right away with a skeleton; fill in when the data arrives (no dead click while it loads).
  const viewLast = async () => {
    const scope = projectSlug ? "project" : "site";
    setView({ kind: "results", title: scope === "project" ? `Last audit · ${projectLabel ?? projectSlug}` : "Last audit", note: "Loading…", result: null, scope });
    const loaded = await audit.loadLast();
    setView((v) => {
      if (v.kind !== "results" || !v.title.startsWith("Last audit")) return v; // user navigated back meanwhile
      if (!loaded) return { ...v, note: undefined, error: "Couldn't load the last audit." };
      lastAt.current = loaded.at;
      return lastView(loaded.result, loaded.at, loaded.runId, scope);
    });
  };

  const rowBase = "flex w-full cursor-pointer items-center justify-between gap-4 rounded-lg px-3 py-2.5 text-left text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50";
  const running = (k: "site" | "page") => audit.running?.kind === k;

  return (
    // Top-right. On mobile, sit below the fixed MobileNav bar (its menu button owns the top-right corner).
    <div ref={rootRef} className="fixed right-4 top-[72px] z-[60] md:right-6 md:top-5">
      {/* Panel: menu ↔ results, animated between explicit sizes */}
      <div
        role="dialog"
        aria-label="AI Audit & review"
        className={`absolute right-0 top-[56px] origin-top-right overflow-hidden rounded-xl border border-zinc-800 bg-[#0a0a0a]/95 shadow-2xl shadow-black/60 backdrop-blur transition-[width,height,opacity,transform] duration-300 ease-out ${
          open ? "pointer-events-auto scale-100 opacity-100" : "pointer-events-none scale-95 opacity-0"
        }`}
        style={{
          width: expanded ? "min(960px, calc(100vw - 2rem))" : MENU_WIDTH,
          height: expanded ? "min(80vh, 780px)" : menuHeight || "auto",
        }}
      >
        {view.kind === "menu" ? (
          <div ref={menuRef} className="flex flex-col p-1.5">
            <ComingSoon show={!canRun}>
              <button type="button" className={`${rowBase} hover:bg-zinc-800/70`} onClick={running("site") ? () => setView({ kind: "live" }) : runSite} disabled={(busy && !running("site")) || !canRun}>
                <span className="flex items-center gap-2 text-zinc-100">{running("site") && <Spinner />}Start new audit</span>
                <span className="text-xs text-zinc-500">{running("site") ? (audit.progress ? `${audit.progress.done}/${audit.progress.total} pages · view` : "starting…") : "whole site"}</span>
              </button>
            </ComingSoon>
            <button type="button" className={`${rowBase} hover:bg-zinc-800/70`} onClick={viewLast} disabled={busy || last === null}>
              <span className="text-zinc-100">View last audit</span>
              <span className="text-xs text-zinc-500">
                {last === undefined ? "…" : last === null ? "none yet" : `${shortDate(last.at)}${last.scores ? ` · ${last.scores.rules}` : ""}`}
              </span>
            </button>
            {projectSlug && (
              <>
                <div className="my-1.5 border-t border-zinc-800" />
                <ComingSoon show={!canRun}>
                  <button type="button" className={`${rowBase} hover:bg-zinc-800/70`} onClick={runProject} disabled={busy || !canRun}>
                    <span className="flex items-center gap-2 text-zinc-100">{running("page") && <Spinner />}Audit this project</span>
                    <span className="max-w-[9rem] truncate text-xs text-zinc-500">{running("page") ? `${audit.elapsed}s` : projectLabel ?? projectSlug}</span>
                  </button>
                </ComingSoon>
              </>
            )}
            {busy && (
              <p className="px-3 pb-2 pt-1 text-[11px] leading-snug text-zinc-500">
                {audit.running?.kind === "site"
                  ? `Auditing page by page against 65 rules with the AI editor${audit.progress ? ` (${audit.progress.done} of ${audit.progress.total} done${audit.progress.failed ? `, ${audit.progress.failed} failed` : ""})` : ""}. About 15–30 s per page.`
                  : "Reviewing this project. Usually 20–30 seconds."}{" "}
                You can close this panel; it keeps running.
              </p>
            )}
            {audit.error && <p className="px-3 pb-2 pt-1 text-[11px] text-red-400">{audit.error}</p>}
          </div>
        ) : view.kind === "live" ? (
          <div className="flex h-full flex-col">
            <div className="flex items-center gap-3 border-b border-zinc-800 px-4 py-3">
              <button type="button" onClick={() => setView({ kind: "menu" })} className="cursor-pointer rounded-md px-1.5 py-0.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200" aria-label="Back">
                ←
              </button>
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="flex items-center gap-2 text-sm text-zinc-100"><Spinner />Whole-site audit · in progress</span>
                <span className="text-[11px] text-zinc-500">
                  {audit.progress ? `${audit.progress.done} of ${audit.progress.total} pages done` : "Starting…"} · keeps running if you close this
                </span>
              </div>
              <button type="button" onClick={() => setOpen(false)} className="cursor-pointer rounded-md px-2 py-0.5 text-xl leading-none text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200" aria-label="Close">
                ×
              </button>
            </div>
            <div className="audit-scroll flex-1 overflow-y-auto px-5 py-5">
              {audit.live ? <LiveSiteReport pages={audit.live} labels={navLabels} runId={audit.liveRunId ?? undefined} /> : <ReportSkeleton />}
            </div>
          </div>
        ) : (
          <div className="flex h-full flex-col">
            <div className="flex items-center gap-3 border-b border-zinc-800 px-4 py-3">
              <button type="button" onClick={() => setView({ kind: "menu" })} className="cursor-pointer rounded-md px-1.5 py-0.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200" aria-label="Back">
                ←
              </button>
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-sm text-zinc-100">{view.title}</span>
                {view.note && <span className="text-[11px] text-zinc-500">{view.note}</span>}
              </div>
              {view.full && projectSlug && (
                <button type="button"
                  onClick={() => setView(lastView(view.full!, lastAt.current || view.full!.createdAt, view.runId ?? "", view.scope === "project" ? "site" : "project"))}
                  className="cursor-pointer rounded-md border border-zinc-800 px-2.5 py-1 text-[11px] text-zinc-400 hover:border-zinc-600 hover:text-zinc-200">
                  {view.scope === "project" ? "Show whole site" : "Show this project"}
                </button>
              )}
              <button type="button" onClick={() => setOpen(false)} className="cursor-pointer rounded-md px-2 py-0.5 text-xl leading-none text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200" aria-label="Close">
                ×
              </button>
            </div>
            <div className="audit-scroll flex-1 overflow-y-auto px-5 py-5">
              {view.result ? (
                <AuditReport result={view.result} runId={view.runId} />
              ) : view.error ? (
                <div className="flex flex-col items-start gap-3 py-10">
                  <p className="text-sm text-red-300">{audit.error || view.error}</p>
                  <div className="flex gap-2">
                    <button type="button" onClick={viewLast} className="cursor-pointer rounded-md border border-zinc-700 px-3 py-1.5 text-xs text-zinc-200 hover:border-zinc-500">Try again</button>
                    <button type="button" onClick={() => setView({ kind: "menu" })} className="cursor-pointer rounded-md px-3 py-1.5 text-xs text-zinc-500 hover:text-zinc-300">Back</button>
                  </div>
                </div>
              ) : (
                <ReportSkeleton />
              )}
            </div>
          </div>
        )}
      </div>

      {/* Launcher: black disc inside a fine light gradient ring (like the Next.js dev indicator) */}
      <button
        type="button"
        aria-label="AI Audit & review"
        aria-expanded={open}
        onClick={() => {
          // Opening from the launcher always starts at the menu (results only open from a menu action).
          if (!open) { setView(audit.running?.kind === "site" ? { kind: "live" } : { kind: "menu" }); audit.setError(""); }
          setOpen((o) => !o);
        }}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        className="group relative block cursor-pointer h-11 w-11 rounded-full p-[1.5px] shadow-[0_0_0_1px_rgba(0,0,0,0.9),0_0_22px_rgba(255,255,255,0.16),0_10px_28px_-6px_rgba(0,0,0,0.8)] transition-[transform,box-shadow] duration-200 ease-out hover:scale-[1.06] hover:shadow-[0_0_0_1px_rgba(0,0,0,0.9),0_0_30px_rgba(255,255,255,0.26),0_10px_28px_-6px_rgba(0,0,0,0.8)] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50"
        style={{ background: "linear-gradient(145deg, rgba(255,255,255,0.85), rgba(255,255,255,0.22) 40%, rgba(255,255,255,0.18) 62%, rgba(255,255,255,0.6))" }}
      >
        {busy && (
          <span aria-hidden className="absolute inset-0 animate-spin rounded-full [animation-duration:1.6s]"
            style={{ background: "conic-gradient(from 0deg, transparent 0 70%, rgba(255,255,255,0.9) 88%, transparent 100%)" }} />
        )}
        <span className={`relative flex h-full w-full items-center justify-center rounded-full transition-colors ${open ? "bg-[#26262a]" : "bg-[#1c1c1e] group-hover:bg-[#232326]"}`}
          style={{ boxShadow: "inset 0 1px 0 rgba(255,255,255,0.14), inset 0 -8px 14px rgba(0,0,0,0.45)" }}>
          <SparkleIcon className="h-[22px] w-[22px] drop-shadow-[0_0_6px_rgba(255,255,255,0.35)] transition-transform duration-300 group-hover:rotate-12" />
        </span>
      </button>
      {hover && !open && (
        <span className="pointer-events-none absolute right-[56px] top-1/2 -translate-y-1/2 whitespace-nowrap rounded-md border border-zinc-800 bg-[#0a0a0a] px-2.5 py-1 text-xs text-zinc-200 shadow-lg shadow-black/50">
          {busy ? `AI Audit & review · ${audit.progress ? `${audit.progress.done}/${audit.progress.total} pages` : `running ${audit.elapsed}s`}` : "AI Audit & review"}
        </span>
      )}
    </div>
  );
}
