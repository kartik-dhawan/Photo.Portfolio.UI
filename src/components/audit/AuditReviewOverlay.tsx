"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { useAppSelector } from "@/store";
import { getAuthToken } from "@/store/auth";
import { useTenant } from "@/components/TenantProvider";
import { AUDIT_API_ROUTES } from "@/routeConfig/apiRoutes";
import type { AuditFinding, AuditResult } from "@/lib/audit/types";

/**
 * Review mode: open any project page with ?audit=<runId> (the report's links do this) and every flagged
 * photo/video and text block is outlined on the real page; hovering one shows its issues. Page-level issues
 * (tags, story, metadata…) are listed in a small review bar. Owner/superAdmin only: the run is fetched through
 * the authenticated API, so for anyone else nothing happens.
 */

type Sev = AuditFinding["severity"];
const SEV_RANK: Record<Sev, number> = { error: 0, warning: 1, info: 2 };
const SEV_DOT: Record<Sev, string> = { error: "bg-red-400", warning: "bg-amber-400", info: "bg-sky-400" };
const TEXT_CATEGORIES = new Set(["text", "cliche"]);

function worst(fs: AuditFinding[]): Sev {
  return fs.reduce<Sev>((w, f) => (SEV_RANK[f.severity] < SEV_RANK[w] ? f.severity : w), "info");
}

export default function AuditReviewOverlay() {
  const { isAuthenticated, uid, role } = useAppSelector((s) => s.auth);
  const { userId: tenantUid, username } = useTenant();
  const pathname = usePathname();

  const [exited, setExited] = useState(0); // bumps when the user leaves review mode
  const [data, setData] = useState<{ key: string; findings: AuditFinding[] | null; error?: boolean } | null>(null);
  const [hover, setHover] = useState<{ rect: DOMRect; items: AuditFinding[] } | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const flagged = useRef(new Map<string, AuditFinding[]>());

  const isOwner = isAuthenticated && !!uid && (uid === tenantUid || role === "superAdmin");
  const asUser = role === "superAdmin" && uid !== tenantUid ? tenantUid : undefined;

  // Current project slug = last path segment (ignoring the /{username} prefix).
  const slug = useMemo(() => {
    const segs = (pathname ?? "").split("/").filter(Boolean);
    const last = segs[segs.length - 1];
    return last && last !== username ? last : null;
  }, [pathname, username]);

  // ?audit=<runId|last>, read on each navigation (no useSearchParams → no Suspense needed in the layout).
  // On the server this is null; the component renders nothing until data loads, so hydration matches.
  const reviewId = useMemo(
    () => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("audit")),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-read when the path changes or the user exits
    [pathname, exited],
  );

  const enabled = !!reviewId && isOwner && !!slug;
  const requestKey = enabled ? `${reviewId}|${slug}|${asUser ?? ""}` : null;
  const status: "idle" | "loading" | "ready" | "error" = !requestKey ? "idle" : data?.key !== requestKey ? "loading" : data.error ? "error" : "ready";
  const findings = status === "ready" ? data!.findings : null;

  // Load the run and keep this page's findings (state is only set from the async callback).
  useEffect(() => {
    if (!requestKey || !reviewId || !slug) return;
    let cancelled = false;
    (async () => {
      try {
        const token = getAuthToken();
        const url = reviewId === "last" ? AUDIT_API_ROUTES.last(asUser, true) : AUDIT_API_ROUTES.run(reviewId, asUser);
        const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
        const res = await fetch(url, { headers });
        if (!res.ok) throw new Error(String(res.status));
        let result = ((await res.json()) as { result?: AuditResult | null }).result ?? null;
        // A whole-site audit still in progress has no final result yet: use this page's own result if it's done.
        if (!result && reviewId !== "last") {
          const pageRes = await fetch(AUDIT_API_ROUTES.sitePage(reviewId, slug, asUser), { headers });
          if (pageRes.ok) result = ((await pageRes.json()) as { result?: AuditResult | null }).result ?? null;
        }
        if (!cancelled) setData({ key: requestKey, findings: (result?.findings ?? []).filter((f) => f.slug === slug) });
      } catch {
        if (!cancelled) setData({ key: requestKey, findings: null, error: true });
      }
    })();
    return () => { cancelled = true; };
  }, [requestKey, reviewId, slug, asUser]);

  // Split: media findings → their exact element; text/cliché findings → the story blocks; the rest → page list.
  const { byElement, textFindings, pageLevel } = useMemo(() => {
    const byEl = new Map<string, AuditFinding[]>();
    const text: AuditFinding[] = [];
    const page: AuditFinding[] = [];
    for (const f of findings ?? []) {
      if (f.media) {
        const id = `media-${f.media.blockId}-${f.media.index}`;
        byEl.set(id, [...(byEl.get(id) ?? []), f]);
      } else if (TEXT_CATEGORIES.has(f.category)) text.push(f);
      else page.push(f);
    }
    return { byElement: byEl, textFindings: text, pageLevel: page };
  }, [findings]);

  // Apply outlines to the real elements (they may render after hydration, so retry for a few seconds).
  useEffect(() => {
    if (status !== "ready") return;
    const applied: HTMLElement[] = [];
    const map = new Map<string, AuditFinding[]>();
    const apply = () => {
      const targets = new Map(byElement);
      const storyBlocks = Array.from(document.querySelectorAll<HTMLElement>('[data-block-type="richtext"]'));
      if (textFindings.length) for (const b of storyBlocks) targets.set(b.id, textFindings);
      let missing = 0;
      for (const [id, fs] of targets) {
        const el = document.getElementById(id);
        if (!el) { missing++; continue; }
        if (el.dataset.auditFlag) continue;
        el.dataset.auditFlag = worst(fs);
        el.dataset.auditCount = String(fs.length);
        el.classList.add("audit-flag");
        applied.push(el);
        map.set(id, fs);
      }
      flagged.current = map;
      return missing;
    };
    const started = Date.now();
    const timer = setInterval(() => {
      if (apply() === 0 || Date.now() - started > 8000) clearInterval(timer);
    }, 250);
    apply();
    return () => {
      clearInterval(timer);
      for (const el of applied) { el.classList.remove("audit-flag"); delete el.dataset.auditFlag; delete el.dataset.auditCount; }
      flagged.current = new Map();
    };
  }, [status, byElement, textFindings]);

  // One delegated hover listener for all outlined elements.
  useEffect(() => {
    if (status !== "ready") return;
    const over = (e: MouseEvent) => {
      const el = (e.target as HTMLElement | null)?.closest<HTMLElement>("[data-audit-flag]");
      if (!el) { setHover(null); return; }
      const items = flagged.current.get(el.id);
      if (items) setHover({ rect: el.getBoundingClientRect(), items });
    };
    const hide = () => setHover(null);
    document.addEventListener("mouseover", over);
    window.addEventListener("scroll", hide, true);
    return () => { document.removeEventListener("mouseover", over); window.removeEventListener("scroll", hide, true); };
  }, [status]);

  const exit = useCallback(() => {
    const url = new URL(window.location.href);
    url.searchParams.delete("audit");
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    setExited((n) => n + 1);
    setHover(null);
  }, []);

  if (status === "idle") return null;

  const flaggedCount = byElement.size + (textFindings.length ? 1 : 0);
  const counts = (findings ?? []).reduce((a, f) => ((a[f.severity] += 1), a), { error: 0, warning: 0, info: 0 } as Record<Sev, number>);

  return (
    <>
      {/* Review bar: under the AI widget */}
      <div className="fixed right-4 top-[132px] z-[59] w-[300px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-zinc-800 bg-[#0a0a0a]/95 text-sm shadow-2xl shadow-black/60 backdrop-blur md:right-6 md:top-20">
        <div className="flex items-center gap-2 px-3.5 py-2.5">
          <span className="h-2 w-2 animate-pulse rounded-full bg-yellow-400" />
          <span className="flex-1 text-zinc-100">Audit review</span>
          <button type="button" onClick={exit} className="cursor-pointer rounded-md px-2 py-0.5 text-xs text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200">Exit</button>
        </div>
        <div className="border-t border-zinc-800 px-3.5 py-2.5 text-xs text-zinc-400">
          {status === "loading" && "Loading this page's findings…"}
          {status === "error" && <span className="text-red-300">Couldn&apos;t load this audit.</span>}
          {status === "ready" && (findings?.length ? (
            <>
              <p>
                <span className="text-red-300">{counts.error} fix</span> · <span className="text-amber-300">{counts.warning} improve</span> · <span className="text-sky-300">{counts.info} tips</span>
                {" · "}{flaggedCount} outlined on the page
              </p>
              <p className="mt-1 text-zinc-500">Hover an outlined photo, video or text to see why.</p>
              {pageLevel.length > 0 && (
                <button type="button" onClick={() => setListOpen((o) => !o)} className="mt-2 cursor-pointer text-zinc-300 hover:text-white">
                  {listOpen ? "▾" : "▸"} {pageLevel.length} page-level issue{pageLevel.length > 1 ? "s" : ""}
                </button>
              )}
            </>
          ) : <span className="text-emerald-300">✓ No issues on this page.</span>)}
        </div>
        {listOpen && pageLevel.length > 0 && (
          <ul className="audit-scroll max-h-64 overflow-y-auto border-t border-zinc-800 px-3.5 py-2.5">
            {[...pageLevel].sort((a, b) => SEV_RANK[a.severity] - SEV_RANK[b.severity]).map((f) => (
              <li key={f.id} className="flex gap-2 py-1 text-xs text-zinc-300">
                <span className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${SEV_DOT[f.severity]}`} />
                <span>{f.message}{f.suggestion && <span className="block italic text-zinc-500">→ {f.suggestion}</span>}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Hover tooltip */}
      {hover && createPortal(<ReasonTooltip rect={hover.rect} items={hover.items} />, document.body)}
    </>
  );
}

function ReasonTooltip({ rect, items }: { rect: DOMRect; items: AuditFinding[] }) {
  const W = 340;
  const sorted = [...items].sort((a, b) => SEV_RANK[a.severity] - SEV_RANK[b.severity]);
  const left = Math.min(Math.max(8, rect.left), window.innerWidth - W - 8);
  const below = rect.top < 220;
  const style: React.CSSProperties = below
    ? { left, top: Math.min(rect.bottom + 8, window.innerHeight - 40), width: W }
    : { left, bottom: window.innerHeight - rect.top + 8, width: W };
  return (
    <div className="pointer-events-none fixed z-[85] rounded-xl border border-zinc-700 bg-[#0a0a0a]/95 p-3 shadow-2xl shadow-black/70 backdrop-blur" style={style}>
      <ul className="flex flex-col gap-2">
        {sorted.slice(0, 6).map((f) => (
          <li key={f.id} className="flex gap-2 text-xs leading-snug">
            <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${SEV_DOT[f.severity]}`} />
            <span className="text-zinc-200">
              {f.message}
              {f.source === "ai" && <span className="ml-1 text-[10px] uppercase tracking-wider text-violet-300/80">AI</span>}
              {f.suggestion && <span className="mt-0.5 block italic text-zinc-400">→ {f.suggestion}</span>}
            </span>
          </li>
        ))}
        {sorted.length > 6 && <li className="text-[11px] text-zinc-500">+{sorted.length - 6} more</li>}
      </ul>
    </div>
  );
}
