"use client";

/* eslint-disable @next/next/no-img-element -- small remote thumbnails from Cloudinary/YouTube; next/image would need extra remote config */
import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { createContext, useContext } from "react";
// Fallback descriptions for results saved before checks carried their own (copied from portfolio-auditor: `npm run rules`).
import ruleCatalog from "@/lib/audit/rules-catalog.json";

const RULE_CATALOG = (ruleCatalog as { rules: Record<string, { name: string; description: string }> }).rules;
import { useTenant } from "@/components/TenantProvider";

/** Firestore run id of the report being shown: page links add ?audit=<id> so the page opens in review mode. */
const RunIdContext = createContext<string | undefined>(undefined);
function useReviewHref() {
  const { prefixRoute } = useTenant();
  const runId = useContext(RunIdContext);
  return (slug: string, hash = "") => `${prefixRoute(`/${slug}`)}${runId ? `?audit=${encodeURIComponent(runId)}` : ""}${hash}`;
}
import type { AuditCheck, AuditFinding, AuditPage, AuditResult } from "@/lib/audit/types";

// ── helpers ───────────────────────────────────────────────────────────────────────────────────────────

/** Small, fast thumbnail for a finding's media: Cloudinary transforms, YouTube stills, or the poster. */
function thumbFor(m: NonNullable<AuditFinding["media"]>): string | null {
  if (m.kind === "youtube") {
    const id = m.url.match(/(?:v=|youtu\.be\/|embed\/|shorts\/)([\w-]{11})/)?.[1];
    return id ? `https://img.youtube.com/vi/${id}/mqdefault.jpg` : null;
  }
  if (m.kind === "instagram") return null;
  const src = m.kind === "video" && m.poster ? m.poster : m.url;
  if (src.includes("res.cloudinary.com")) {
    if (src.includes("/video/upload/")) {
      // Cloudinary serves a video frame as an image when the extension is .jpg
      return src.replace("/video/upload/", "/video/upload/c_fill,w_240,h_240,so_1/").replace(/\.(mp4|mov|webm|m4v)(\?.*)?$/i, ".jpg");
    }
    return src.replace("/image/upload/", "/image/upload/c_fill,w_240,h_240,q_auto,f_auto/");
  }
  return m.kind === "image" || (m.kind === "video" && m.poster) ? src : null;
}

const SEV_ORDER = { error: 0, warning: 1, info: 2 } as const;
const NOUN: Record<string, [string, string]> = { image: ["photo", "photos"], video: ["video", "videos"], youtube: ["YouTube video", "YouTube videos"], instagram: ["Instagram post", "Instagram posts"] };

interface Group {
  key: string;
  ruleId: string;
  name: string;
  severity: AuditFinding["severity"];
  source: AuditFinding["source"];
  items: AuditFinding[];
}

/** One group per rule (per page): "6 photos have no title" instead of six identical lines. */
function groupFindings(findings: AuditFinding[], names: Map<string, string>): Group[] {
  const by = new Map<string, Group>();
  for (const f of findings) {
    const key = `${f.ruleId}|${f.source}`;
    const g = by.get(key) ?? { key, ruleId: f.ruleId, name: names.get(f.ruleId) ?? f.ruleId, severity: f.severity, source: f.source, items: [] };
    if (SEV_ORDER[f.severity] < SEV_ORDER[g.severity]) g.severity = f.severity;
    g.items.push(f);
    by.set(key, g);
  }
  return [...by.values()].sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity] || b.items.length - a.items.length);
}

/** Plain-language heading for a group. */
function headline(g: Group): string {
  const media = g.items.filter((f) => f.media);
  const same = g.items.every((f) => f.message === g.items[0].message);
  if (media.length === g.items.length && media.length > 1) {
    const kinds = new Set(media.map((f) => f.media!.kind));
    const [one, many] = kinds.size === 1 ? NOUN[[...kinds][0]] : ["item", "items"];
    const what = same ? g.items[0].message.replace(/\s*\(.*\)$/, "") : g.name.toLowerCase();
    return `${media.length} ${media.length === 1 ? one : many}: ${what}`;
  }
  if (g.items.length === 1) return g.items[0].message;
  return same ? `${g.items[0].message} (×${g.items.length})` : `${g.name} · ${g.items.length} issues`;
}

function scoreTone(score: number, max = 100) {
  const p = (score / max) * 100;
  return p >= 80 ? "text-emerald-300" : p >= 50 ? "text-amber-300" : "text-red-300";
}
const fmtSec = (s: unknown) => { const n = Number(s ?? 0); return n >= 60 ? `${Math.floor(n / 60)}m ${n % 60}s` : `${n}s`; };

// ── pieces ─────────────────────────────────────────────────────────────────────────────────────────────

/** Shown when a photo/video has no preview or fails to load (404, removed, unsupported). */
function MediaPlaceholder({ kind, large = false }: { kind: NonNullable<AuditFinding["media"]>["kind"]; large?: boolean }) {
  const isVideo = kind !== "image";
  const icon = large ? "h-10 w-10" : "h-5 w-5";
  return (
    <span className="flex h-full w-full flex-col items-center justify-center gap-1 bg-[repeating-linear-gradient(135deg,#18181b_0_6px,#141416_6px_12px)] text-zinc-500">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" className={icon} aria-hidden>
        {isVideo ? (
          <>
            <rect x="3" y="6" width="13" height="12" rx="2" />
            <path d="M16 10.5l5-3v9l-5-3" />
            <path d="M3 3l18 18" className="text-red-400/80" stroke="currentColor" />
          </>
        ) : (
          <>
            <rect x="3" y="4" width="18" height="16" rx="2" />
            <circle cx="9" cy="10" r="1.5" />
            <path d="M21 16l-5-5-8 8" />
            <path d="M3 3l18 18" className="text-red-400/80" stroke="currentColor" />
          </>
        )}
      </svg>
      <span className={large ? "text-xs" : "text-[9px] leading-none"}>{kind === "instagram" ? "Instagram" : "unavailable"}</span>
    </span>
  );
}

/** Larger asset for the hover preview: Cloudinary-resized still for photos, a light clip for videos. */
function previewFor(m: NonNullable<AuditFinding["media"]>): { img?: string; video?: string } {
  if (m.kind === "youtube") {
    const id = m.url.match(/(?:v=|youtu\.be\/|embed\/|shorts\/)([\w-]{11})/)?.[1];
    return id ? { img: `https://img.youtube.com/vi/${id}/hqdefault.jpg` } : {};
  }
  if (m.kind === "instagram") return {};
  if (m.kind === "video") {
    if (m.url.includes("res.cloudinary.com/") && m.url.includes("/video/upload/")) return { video: m.url.replace("/video/upload/", "/video/upload/w_640,q_auto/") };
    return { video: m.url };
  }
  return { img: m.url.includes("res.cloudinary.com/") ? m.url.replace("/image/upload/", "/image/upload/c_limit,w_720,q_auto,f_auto/") : m.url };
}

const PREVIEW_W = 320;

/** Thumbnail → opens the portfolio page in a new tab, scrolled to this exact item (#media-{blockId}-{index}). Hover → large preview. */
function Thumb({ f }: { f: AuditFinding }) {
  const reviewHref = useReviewHref();
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [failed, setFailed] = useState(false); // thumbnail didn't load (e.g. the file 404s)
  const [previewFailed, setPreviewFailed] = useState(false);
  const m = f.media!;
  const src = thumbFor(m);
  const label = m.title ?? `Untitled ${NOUN[m.kind]?.[0] ?? "item"}`;
  const href = reviewHref(f.slug, `#media-${m.blockId}-${m.index}`);
  const preview = rect ? previewFor(m) : null;

  // Place the preview beside the thumbnail, flipping to stay on screen.
  let style: React.CSSProperties = {};
  if (rect && typeof window !== "undefined") {
    const h = 240 + 56;
    const left = Math.min(Math.max(8, rect.left + rect.width / 2 - PREVIEW_W / 2), window.innerWidth - PREVIEW_W - 8);
    const top = rect.top - h - 10 > 8 ? rect.top - h - 10 : Math.min(rect.bottom + 10, window.innerHeight - h - 8);
    style = { left, top, width: PREVIEW_W };
  }

  return (
    <>
      <a href={href} target="_blank" rel="noreferrer" aria-label={`${label}: ${f.message}. Open on the page`}
        onMouseEnter={(e) => setRect(e.currentTarget.getBoundingClientRect())}
        onMouseLeave={() => setRect(null)}
        onFocus={(e) => setRect(e.currentTarget.getBoundingClientRect())}
        onBlur={() => setRect(null)}
        className="group/t relative block h-16 w-16 shrink-0 cursor-pointer overflow-hidden rounded-md border border-zinc-800 bg-zinc-900 transition hover:border-yellow-400/70">
        {src && !failed ? (
          <img src={src} alt="" loading="lazy" onError={() => setFailed(true)} className="h-full w-full object-cover transition-transform duration-300 group-hover/t:scale-110" />
        ) : (
          <MediaPlaceholder kind={m.kind} />
        )}
        {m.kind !== "image" && src && !failed && <span className="absolute bottom-0.5 right-0.5 rounded bg-black/70 px-1 text-[9px] text-white">▶</span>}
      </a>
      {preview && typeof document !== "undefined" && createPortal(
        <div className="pointer-events-none fixed z-[80] overflow-hidden rounded-xl border border-zinc-700 bg-[#0a0a0a] shadow-2xl shadow-black/70" style={style}>
          <div className="flex h-60 items-center justify-center bg-black">
            {failed || previewFailed || (!preview.video && !preview.img) ? (
              <MediaPlaceholder kind={m.kind} large />
            ) : preview.video ? (
              <video src={preview.video} poster={m.poster ?? undefined} autoPlay muted loop playsInline onError={() => setPreviewFailed(true)} className="h-full w-full object-contain" />
            ) : (
              <img src={preview.img} alt="" onError={() => setPreviewFailed(true)} className="h-full w-full object-contain" />
            )}
          </div>
          <div className="flex flex-col gap-0.5 px-3 py-2">
            <span className="truncate text-xs text-zinc-200">{label}</span>
            <span className="text-[11px] leading-snug text-zinc-400">{f.message}</span>
            <span className="text-[10px] text-yellow-300/80">Click to open it on the page ↗</span>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

const TONE = {
  error: { dot: "bg-red-400", text: "text-red-200", ring: "border-red-900/60 bg-red-950/20" },
  warning: { dot: "bg-amber-400", text: "text-amber-100", ring: "border-amber-900/50 bg-amber-950/10" },
  info: { dot: "bg-sky-400", text: "text-zinc-200", ring: "border-zinc-800 bg-zinc-900/30" },
} as const;

function IssueGroup({ g }: { g: Group }) {
  const [open, setOpen] = useState(false);
  const withMedia = g.items.filter((f) => f.media);
  const others = g.items.filter((f) => !f.media);
  const varied = new Set(g.items.map((f) => f.message)).size > 1;
  const tone = TONE[g.severity];
  return (
    <div className={`rounded-lg border px-3.5 py-3 ${tone.ring}`}>
      <div className="flex items-start gap-2.5">
        <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${tone.dot}`} />
        <div className="min-w-0 flex-1">
          <p className={`text-sm leading-snug ${tone.text}`}>{headline(g)}</p>
          {g.source === "ai" && <span className="text-[10px] uppercase tracking-wider text-violet-300/80">AI editor</span>}
        </div>
        {(varied || others.length > 1) && g.items.length > 1 && (
          <button type="button" onClick={() => setOpen((o) => !o)} className="cursor-pointer shrink-0 text-[11px] text-zinc-500 hover:text-zinc-300">
            {open ? "Hide" : "Details"}
          </button>
        )}
      </div>
      {withMedia.length > 0 && (
        <div className="audit-scroll mt-2.5 flex gap-2 overflow-x-auto pb-2 pl-4">
          {withMedia.map((f) => <Thumb key={f.id} f={f} />)}
        </div>
      )}
      {(open || (g.items.length === 1 && others.length === 1)) && (
        <ul className="mt-2 flex flex-col gap-1.5 pl-4">
          {g.items.map((f) => (
            <li key={f.id} className="text-xs leading-relaxed text-zinc-400">
              {g.items.length > 1 && <span className="text-zinc-500">{f.media?.title ?? f.target}: </span>}
              {g.items.length > 1 && f.message}
              {f.suggestion && <span className="mt-0.5 block text-zinc-300">→ <span className="italic">{f.suggestion}</span></span>}
            </li>
          ))}
        </ul>
      )}
      {!open && g.items.length > 1 && g.items[0].suggestion && (
        <p className="mt-2 pl-4 text-xs italic text-zinc-400">→ {g.items[0].suggestion}</p>
      )}
    </div>
  );
}

function Section({ title, hint, groups, collapsed = false }: { title: string; hint?: string; groups: Group[]; collapsed?: boolean }) {
  const [open, setOpen] = useState(!collapsed);
  if (!groups.length) return null;
  return (
    <div className="flex flex-col gap-2">
      <button type="button" onClick={() => setOpen((o) => !o)} className="cursor-pointer flex items-baseline gap-2 text-left">
        <span className="text-[11px] font-medium uppercase tracking-[0.14em] text-zinc-400">{title}</span>
        <span className="text-[11px] text-zinc-600">{groups.length}{hint ? ` · ${hint}` : ""}</span>
        <span className="ml-auto text-[11px] text-zinc-600">{open ? "−" : "+"}</span>
      </button>
      {open && <div className="flex flex-col gap-2">{groups.map((g) => <IssueGroup key={g.key} g={g} />)}</div>}
    </div>
  );
}

function IssueSections({ findings, names }: { findings: AuditFinding[]; names: Map<string, string> }) {
  const code = findings.filter((f) => f.source === "code");
  const fixNow = groupFindings(code.filter((f) => f.severity === "error"), names);
  const improve = groupFindings(code.filter((f) => f.severity === "warning"), names);
  const writing = groupFindings(findings.filter((f) => f.source === "ai"), names);
  const tips = groupFindings(code.filter((f) => f.severity === "info"), names);
  if (!findings.length) return <p className="text-sm text-emerald-300">✓ Nothing to fix here.</p>;
  return (
    <div className="flex flex-col gap-5">
      <Section title="Fix now" hint="visitors notice these" groups={fixNow} />
      <Section title="Improve" groups={improve} />
      <Section title="Writing review" hint="AI editor" groups={writing} />
      <Section title="Tips" groups={tips} collapsed />
    </div>
  );
}

function ChecksSummary({ checks }: { checks: AuditCheck[] }) {
  const [open, setOpen] = useState(false);
  const shown = checks.filter((c) => c.status !== "n/a");
  const passing = shown.filter((c) => c.status === "pass");
  const style: Record<AuditCheck["status"], string> = {
    pass: "border-emerald-800/60 text-emerald-300", fail: "border-red-800/60 text-red-300", warn: "border-amber-800/60 text-amber-300",
    tip: "border-sky-900/60 text-sky-300", "n/a": "border-zinc-800 text-zinc-600",
  };
  return (
    <div>
      <button type="button" onClick={() => setOpen((o) => !o)} className="cursor-pointer flex items-center gap-2 text-xs text-zinc-400 hover:text-zinc-200">
        <span className="text-emerald-400">✓ {passing.length} of {shown.length} checks passing</span>
        <span className="text-zinc-600">{open ? "hide" : "show all"}</span>
      </button>
      {open && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {[...shown].sort((a, b) => ["fail", "warn", "tip", "pass"].indexOf(a.status) - ["fail", "warn", "tip", "pass"].indexOf(b.status)).map((c) => (
            <span key={c.ruleId} className={`group/chip relative cursor-help rounded-full border px-2 py-0.5 text-[11px] ${style[c.status]}`}>
              {c.status === "pass" ? "✓" : c.status === "fail" ? "✕" : c.status === "warn" ? "!" : "i"} {c.name}
              <span role="tooltip" className="pointer-events-none absolute bottom-full left-0 z-20 mb-1.5 w-60 rounded-lg border border-zinc-700 bg-[#0a0a0a] px-2.5 py-2 text-[11px] leading-snug text-zinc-200 opacity-0 shadow-xl shadow-black/60 transition-opacity duration-150 group-hover/chip:opacity-100">
                {c.description ?? RULE_CATALOG[c.ruleId]?.description ?? c.name}
                <span className="mt-1 block text-[10px] text-zinc-500">
                  {c.status === "pass" ? "Passing" : c.status === "fail" ? "Failing" : c.status === "warn" ? "Needs improvement" : "Tip"}
                  {c.kind === "ai" ? " · judged by AI" : ""}
                </span>
              </span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function PageCard({ page, findings, names, defaultOpen }: { page: AuditPage; findings: AuditFinding[]; names: Map<string, string>; defaultOpen: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const m = page.metrics as Record<string, number | null>;
  const errors = findings.filter((f) => f.severity === "error").length;
  const warnings = findings.filter((f) => f.severity === "warning").length;
  const cover = findings.find((f) => f.media && thumbFor(f.media));
  return (
    <div className="overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950/70">
      <button type="button" onClick={() => setOpen((o) => !o)} className="cursor-pointer flex w-full items-center gap-4 px-4 py-3.5 text-left hover:bg-zinc-900/50">
        <span className={`w-9 text-right text-xl tabular-nums ${scoreTone(page.scores.rules)}`}>{page.scores.rules}</span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm text-zinc-100">{page.label}</p>
          <p className="text-[11px] text-zinc-500">
            {errors > 0 && <span className="text-red-300">{errors} to fix</span>}
            {errors > 0 && warnings > 0 && " · "}
            {warnings > 0 && <span className="text-amber-300">{warnings} to improve</span>}
            {!errors && !warnings && <span className="text-emerald-300">looks good</span>}
            {page.scores.client !== null && <span> · client appeal {page.scores.client}/10</span>}
          </p>
        </div>
        {cover && <img src={thumbFor(cover.media!)!} alt="" onError={(e) => { e.currentTarget.style.display = "none"; }} className="hidden h-10 w-10 rounded object-cover opacity-80 sm:block" />}
        <span className="text-zinc-600">{open ? "−" : "+"}</span>
      </button>
      {open && (
        <div className="flex flex-col gap-5 border-t border-zinc-800 px-4 py-4">
          {page.clientView && <p className="border-l-2 border-zinc-700 pl-3 text-sm italic leading-relaxed text-zinc-300">{page.clientView}</p>}
          <div className="flex flex-wrap gap-2 text-[11px]">
            {[
              ["words", m.words ?? 0], ["read", fmtSec(m.readSeconds)], ["browse", fmtSec(m.browseSeconds)], ["reading ease", m.flesch ?? "–"],
              ["photos", m.photos ?? 0], ["videos", Number(m.videos ?? 0) + Number(m.embeds ?? 0)], ["clichés /100w", m.clichePer100Words ?? 0], ["weight", m.pageWeightMB != null ? `${m.pageWeightMB} MB` : "–"],
            ].map(([k, v]) => (
              <span key={String(k)} className="rounded-full border border-zinc-800 bg-zinc-900/60 px-2.5 py-1 text-zinc-500">
                {k} <span className="text-zinc-200">{String(v)}</span>
              </span>
            ))}
          </div>
          <IssueSections findings={findings} names={names} />
          <div className="flex items-start gap-4">
            <div className="min-w-0 flex-1"><ChecksSummary checks={page.checks} /></div>
            <div className="shrink-0 whitespace-nowrap pt-0.5"><OpenPageLink slug={page.slug} /></div>
          </div>
        </div>
      )}
    </div>
  );
}

function OpenPageLink({ slug }: { slug: string }) {
  const reviewHref = useReviewHref();
  return <a href={reviewHref(slug)} target="_blank" rel="noreferrer" className="cursor-pointer text-xs text-zinc-500 underline-offset-2 hover:text-zinc-200 hover:underline">Open page ↗</a>;
}

function ScoreTile({ label, value, max = 100, sub }: { label: string; value: number | null; max?: number; sub?: string }) {
  return (
    <div className="flex flex-col gap-1 rounded-xl border border-zinc-800 bg-zinc-900/50 px-4 py-3">
      <span className="text-[10px] uppercase tracking-[0.14em] text-zinc-500">{label}</span>
      <span className={`text-3xl tabular-nums ${value === null ? "text-zinc-600" : scoreTone(value, max)}`}>
        {value ?? "–"}<span className="text-sm text-zinc-600">/{max}</span>
      </span>
      {sub && <span className="text-[11px] text-zinc-500">{sub}</span>}
    </div>
  );
}

// ── report ─────────────────────────────────────────────────────────────────────────────────────────────

export default function AuditReport({ result, runId }: { result: AuditResult; runId?: string }) {
  const names = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of [...result.site.checks, ...result.pages.flatMap((p) => p.checks)]) map.set(c.ruleId, c.name);
    return map;
  }, [result]);
  const s = result.summary;
  const pages = [...result.pages].sort((a, b) => a.scores.rules - b.scores.rules);
  const siteFindings = result.findings.filter((f) => !result.pages.some((p) => p.slug === f.slug));
  const labelOf = (slug: string) => result.pages.find((p) => p.slug === slug)?.label ?? (slug === "(site)" ? "Whole site" : slug);

  return (
    <RunIdContext.Provider value={runId}>
    <div className="flex flex-col gap-7">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <ScoreTile label="Rules" value={result.scores.rules} sub={`${result.counts.errors} to fix · ${result.counts.warnings} to improve`} />
        <ScoreTile label="Reading & experience" value={result.scores.experience} />
        <ScoreTile label="Client appeal" value={result.scores.client} max={10} sub="AI's client's-eye view" />
        <ScoreTile label="Checks passing" value={result.counts.passed} max={result.counts.passed + result.counts.failedChecks} />
      </div>

      {s && (
        <div className="flex flex-col gap-4 rounded-xl border border-zinc-800 bg-gradient-to-b from-zinc-900/70 to-zinc-950/40 p-5">
          <p className="text-base leading-relaxed text-zinc-100">“{s.headline}”</p>
          <div className="flex flex-col gap-2.5">
            <span className="text-[11px] uppercase tracking-[0.14em] text-zinc-500">Do these first</span>
            {s.topFixes.map((f, i) => (
              <div key={i} className="flex gap-3">
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-zinc-800 text-[11px] text-zinc-300">{i + 1}</span>
                <div className="min-w-0">
                  <p className="text-sm text-zinc-100">{f.fix}</p>
                  <p className="text-xs text-zinc-500">{labelOf(f.slug)} · {f.why}</p>
                </div>
              </div>
            ))}
          </div>
          {(s.strongest.length > 0 || s.weakest.length > 0) && (
            <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-zinc-500">
              {s.strongest.length > 0 && <span>Strongest: <span className="text-emerald-300">{s.strongest.slice(0, 3).map(labelOf).join(", ")}</span></span>}
              {s.weakest.length > 0 && <span>Weakest: <span className="text-red-300">{s.weakest.slice(0, 3).map(labelOf).join(", ")}</span></span>}
            </div>
          )}
        </div>
      )}

      <div className="flex flex-col gap-2.5">
        <span className="text-[11px] uppercase tracking-[0.14em] text-zinc-500">Pages · worst first</span>
        {pages.map((p, i) => (
          <PageCard key={p.slug} page={p} findings={result.findings.filter((f) => f.slug === p.slug)} names={names} defaultOpen={pages.length === 1 || i === 0} />
        ))}
      </div>

      {result.site.checks.some((c) => c.status !== "n/a") && (
        <div className="flex flex-col gap-3">
          <span className="text-[11px] uppercase tracking-[0.14em] text-zinc-500">Whole site</span>
          <IssueSections findings={siteFindings} names={names} />
          <ChecksSummary checks={result.site.checks} />
        </div>
      )}

      <p className="text-[11px] text-zinc-600">
        {result.input.rulesActive} rules · {result.input.model} · {(result.usage.ms / 1000).toFixed(0)} s · {new Date(result.createdAt).toLocaleString()}
        {!result.findings.some((f) => f.media) && result.findings.length > 0 && " · run a new audit to see photo thumbnails"}
      </p>
    </div>
    </RunIdContext.Provider>
  );
}

// ── live view (whole-site audit in progress) ─────────────────────────────────────────────────────────────

export interface LivePageView { slug: string; status: "queued" | "running" | "done" | "failed"; result?: AuditResult; error?: string }

function PendingTile({ label }: { label: string }) {
  return (
    <div className="flex flex-col gap-1 rounded-xl border border-dashed border-zinc-800 bg-zinc-900/30 px-4 py-3">
      <span className="text-[10px] uppercase tracking-[0.14em] text-zinc-500">{label}</span>
      <span className="animate-pulse text-3xl text-zinc-700">··</span>
      <span className="text-[11px] leading-snug text-zinc-500">Will be loaded when everything finishes</span>
    </div>
  );
}

/**
 * Shown while a whole-site audit runs page by page: each page's card appears as soon as that page is done;
 * the overall scores and the summary arrive at the end (then the full report replaces this view).
 */
export function LiveSiteReport({ pages, labels, runId }: { pages: LivePageView[]; labels: Record<string, string>; runId?: string }) {
  const done = pages.filter((p) => p.status === "done" || p.status === "failed").length;
  const total = pages.length;
  const labelOf = (slug: string) => labels[slug] ?? slug;
  const order = { done: 0, running: 1, failed: 2, queued: 3 } as const;
  const sorted = [...pages].sort((a, b) => order[a.status] - order[b.status]);
  const firstDone = sorted.find((p) => p.status === "done")?.slug;
  return (
    <RunIdContext.Provider value={runId}>
    <div className="flex flex-col gap-7">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <PendingTile label="Rules" />
        <PendingTile label="Reading & experience" />
        <PendingTile label="Client appeal" />
        <PendingTile label="Checks passing" />
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between text-xs">
          <span className="text-zinc-300">Auditing page by page · {done} of {total} done</span>
          <span className="text-zinc-500">The AI summary and overall scores come last</span>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
          <div className="h-full rounded-full bg-zinc-300 transition-[width] duration-500" style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
        </div>
      </div>

      <div className="flex flex-col gap-2.5">
        <span className="text-[11px] uppercase tracking-[0.14em] text-zinc-500">Pages · results appear as each finishes</span>
        {sorted.map((p) => {
          if (p.status === "done" && p.result?.pages[0]) {
            const r = p.result;
            const names = new Map(r.pages[0].checks.map((c) => [c.ruleId, c.name]));
            return <PageCard key={p.slug} page={r.pages[0]} findings={r.findings.filter((f) => f.slug === p.slug)} names={names} defaultOpen={p.slug === firstDone} />;
          }
          return (
            <div key={p.slug} className={`flex items-center gap-4 rounded-xl border px-4 py-3.5 ${p.status === "failed" ? "border-red-900/50 bg-red-950/10" : "border-zinc-800 bg-zinc-950/70"}`}>
              <span className="flex w-9 justify-end">
                {p.status === "running" ? (
                  <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-zinc-700 border-t-zinc-200" aria-hidden />
                ) : p.status === "failed" ? (
                  <span className="text-red-300">✕</span>
                ) : (
                  <span className="h-2 w-2 rounded-full bg-zinc-700" aria-hidden />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <p className={`truncate text-sm ${p.status === "queued" ? "text-zinc-500" : "text-zinc-200"}`}>{labelOf(p.slug)}</p>
                <p className="text-[11px] text-zinc-500">
                  {p.status === "running" ? "Auditing… checking files, rules and asking the AI editor" : p.status === "failed" ? `Couldn't audit: ${p.error ?? "unknown error"}` : "Queued"}
                </p>
              </div>
              {p.status === "running" && <span className="h-10 w-10 animate-pulse rounded bg-zinc-800/70" aria-hidden />}
            </div>
          );
        })}
      </div>
    </div>
    </RunIdContext.Provider>
  );
}
