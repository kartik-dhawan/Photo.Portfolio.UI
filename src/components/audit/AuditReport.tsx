"use client";

import { useState } from "react";
import type { AuditCheck, AuditFinding, AuditPage, AuditResult } from "@/lib/audit/types";

const STATUS_STYLE: Record<AuditCheck["status"], string> = {
  pass: "border-emerald-700/60 bg-emerald-950/40 text-emerald-300",
  fail: "border-red-700/60 bg-red-950/40 text-red-300",
  warn: "border-amber-700/60 bg-amber-950/40 text-amber-300",
  tip: "border-sky-800/60 bg-sky-950/30 text-sky-300",
  "n/a": "border-zinc-800 bg-zinc-900/40 text-zinc-600",
};
const STATUS_ICON: Record<AuditCheck["status"], string> = { pass: "✓", fail: "✕", warn: "!", tip: "i", "n/a": "·" };
const SEVERITY_STYLE: Record<AuditFinding["severity"], string> = {
  error: "text-red-300", warning: "text-amber-300", info: "text-sky-300",
};

function scoreColor(score: number, max = 100) {
  const pct = (score / max) * 100;
  return pct >= 80 ? "text-emerald-300" : pct >= 50 ? "text-amber-300" : "text-red-300";
}

function ScoreTile({ label, value, max = 100 }: { label: string; value: number | null; max?: number }) {
  return (
    <div className="flex flex-col gap-1 rounded border border-zinc-800 bg-zinc-900/60 px-4 py-3">
      <span className="text-[10px] font-mono uppercase tracking-widest text-zinc-500">{label}</span>
      <span className={`font-mono text-2xl ${value === null ? "text-zinc-600" : scoreColor(value, max)}`}>
        {value ?? "–"}
        <span className="text-xs text-zinc-600">/{max}</span>
      </span>
    </div>
  );
}

function CheckChips({ checks }: { checks: AuditCheck[] }) {
  const order: AuditCheck["status"][] = ["fail", "warn", "tip", "pass"];
  const shown = checks.filter((c) => c.status !== "n/a").sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
  return (
    <div className="flex flex-wrap gap-1.5">
      {shown.map((c) => (
        <span key={c.ruleId} title={`${c.ruleId}${c.kind === "ai" ? " (AI)" : ""}`}
          className={`rounded border px-2 py-0.5 text-[11px] font-mono ${STATUS_STYLE[c.status]}`}>
          {STATUS_ICON[c.status]} {c.name}
        </span>
      ))}
    </div>
  );
}

function FindingList({ findings }: { findings: AuditFinding[] }) {
  if (!findings.length) return <p className="text-xs font-mono text-emerald-400">No problems found.</p>;
  const order = { error: 0, warning: 1, info: 2 };
  return (
    <ul className="flex flex-col gap-2">
      {[...findings].sort((a, b) => order[a.severity] - order[b.severity]).map((f) => (
        <li key={f.id} className="text-xs font-mono leading-relaxed">
          <span className={SEVERITY_STYLE[f.severity]}>{f.severity === "error" ? "✕" : f.severity === "warning" ? "!" : "i"} </span>
          <span className="text-zinc-500">{f.target}: </span>
          <span className="text-zinc-300">{f.message}</span>
          {f.source === "ai" && <span className="ml-1 text-[10px] text-zinc-600">AI</span>}
          {f.suggestion && <div className="ml-4 mt-0.5 text-zinc-500 italic">→ {f.suggestion}</div>}
        </li>
      ))}
    </ul>
  );
}

function fmtSec(s: unknown) {
  const n = Number(s ?? 0);
  return n >= 60 ? `${Math.floor(n / 60)}m ${n % 60}s` : `${n}s`;
}

function PageCard({ page, findings }: { page: AuditPage; findings: AuditFinding[] }) {
  const [open, setOpen] = useState(false);
  const m = page.metrics as Record<string, number | null>;
  const applicable = page.checks.filter((c) => c.status !== "n/a");
  const passing = applicable.filter((c) => c.status === "pass").length;
  return (
    <div className="rounded border border-zinc-800 bg-zinc-950/60">
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-4 px-4 py-3 text-left">
        <span className={`w-10 font-mono text-lg ${scoreColor(page.scores.rules)}`}>{page.scores.rules}</span>
        <span className="flex-1 font-mono text-sm text-zinc-200">{page.label}</span>
        <span className="text-[11px] font-mono text-emerald-400">✓ {passing}/{applicable.length}</span>
        {page.verdict && <span className="text-[11px] font-mono uppercase text-zinc-500">{page.verdict}</span>}
        <span className="text-zinc-600">{open ? "−" : "+"}</span>
      </button>
      {open && (
        <div className="flex flex-col gap-4 border-t border-zinc-800 px-4 py-4">
          {page.clientView && <p className="text-xs font-mono text-zinc-400">{page.clientView}</p>}
          <div className="grid grid-cols-2 gap-2 text-[11px] font-mono text-zinc-500 md:grid-cols-4">
            <span>words <b className="text-zinc-300">{m.words ?? 0}</b></span>
            <span>read <b className="text-zinc-300">{fmtSec(m.readSeconds)}</b></span>
            <span>browse <b className="text-zinc-300">{fmtSec(m.browseSeconds)}</b></span>
            <span>reading ease <b className="text-zinc-300">{m.flesch ?? "–"}</b></span>
            <span>photos <b className="text-zinc-300">{m.photos ?? 0}</b></span>
            <span>videos <b className="text-zinc-300">{Number(m.videos ?? 0) + Number(m.embeds ?? 0)}</b></span>
            <span>clichés/100w <b className="text-zinc-300">{m.clichePer100Words ?? 0}</b></span>
            <span>weight <b className="text-zinc-300">{m.pageWeightMB ?? "–"} MB</b></span>
          </div>
          <CheckChips checks={page.checks} />
          <FindingList findings={findings} />
          {page.url && <a href={page.url} className="text-[11px] font-mono text-zinc-500 underline">Open page ↗</a>}
        </div>
      )}
    </div>
  );
}

export default function AuditReport({ result }: { result: AuditResult }) {
  const s = result.summary;
  const siteFindings = result.findings.filter((f) => !result.pages.some((p) => p.slug === f.slug));
  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <ScoreTile label="Rules" value={result.scores.rules} />
        <ScoreTile label="Reading & experience" value={result.scores.experience} />
        <ScoreTile label="Client appeal" value={result.scores.client} max={10} />
        <div className="flex flex-col gap-1 rounded border border-zinc-800 bg-zinc-900/60 px-4 py-3 text-[11px] font-mono">
          <span className="text-emerald-400">✓ {result.counts.passed} checks passing</span>
          <span className="text-red-300">✕ {result.counts.errors} errors</span>
          <span className="text-amber-300">! {result.counts.warnings} warnings</span>
          <span className="text-sky-300">i {result.counts.tips} tips</span>
        </div>
      </div>

      {s && (
        <div className="flex flex-col gap-3">
          <p className="text-sm font-mono text-zinc-300">“{s.headline}”</p>
          <ol className="flex flex-col gap-1.5">
            {s.topFixes.map((f, i) => (
              <li key={i} className="text-xs font-mono text-zinc-400">
                <span className="text-zinc-200">{i + 1}. {f.fix}</span> <span className="text-zinc-600">({f.slug})</span>
                <div className="ml-4 text-zinc-500">{f.why}</div>
              </li>
            ))}
          </ol>
        </div>
      )}

      <div className="flex flex-col gap-2">
        <h3 className="text-[10px] font-mono uppercase tracking-widest text-zinc-500">Pages (click to expand)</h3>
        {[...result.pages].sort((a, b) => a.scores.rules - b.scores.rules).map((p) => (
          <PageCard key={p.slug} page={p} findings={result.findings.filter((f) => f.slug === p.slug)} />
        ))}
      </div>

      {result.site.checks.some((c) => c.status !== "n/a") && (
        <div className="flex flex-col gap-3">
          <h3 className="text-[10px] font-mono uppercase tracking-widest text-zinc-500">Whole site</h3>
          <CheckChips checks={result.site.checks} />
          <FindingList findings={siteFindings} />
        </div>
      )}

      <p className="text-[10px] font-mono text-zinc-600">
        {result.input.rulesActive} rules · {result.input.model} · {(result.usage.ms / 1000).toFixed(0)} s ·{" "}
        {new Date(result.createdAt).toLocaleString()}
      </p>
    </div>
  );
}
