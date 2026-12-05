# Portfolio audit API

Lets a logged-in user audit **their own** portfolio (whole site or one page) with the Portfolio Auditor agent
(`../portfolio-auditor`). Branch: `feature/portfolio-audit-api`.

## How it connects to the agent

```
 Browser (logged in)  ──POST /api/audit/…  Authorization: Bearer <Firebase ID token>──►  this app
   1. verifyAuth() → uid (from the verified token, never from the body)
   2. canEdit(caller, owner) → only the owner or a superAdmin; else 403
   3. buildSnapshot(uid, slug?) → that user's public fields only (src/lib/audit/snapshot.ts)
   4. write portfolio_audits/{uid}/runs/{runId} = running → respond 202 { runId }
   5. after(): POST {AUDITOR_URL}/audit  Authorization: Bearer <AUDITOR_SECRET>  { snapshot, scope, page }
              ◄── AuditResult v1.0 ── save to the run doc (status done | failed)
 Browser polls GET /api/audit/runs/{runId}
```

The auditor service holds only a Gemini key and the shared secret. It never gets Firebase credentials.

## Endpoints

All require `Authorization: Bearer <Firebase ID token>`. A superAdmin may add `?userId=<uid>` to act on
another user's portfolio; anyone else gets `403` for a uid that isn't theirs.

| Method & path | Body | Returns |
|---|---|---|
| `POST /api/audit/site` | `{ aiRules? }` | `202 { runId, status: "running", mode: "split", pages: [slug…] }` |
| `POST /api/audit/site/{runId}/pages/{slug}` | `{ aiRules? }` | audits one page of the run (~10–30 s) → `{ slug, status, scores }` |
| `POST /api/audit/site/{runId}/finish` | `{ aiRules? }` | combines the page results (auditor `/audit/summary`), saves the run, makes it the **last audit** |
| `POST /api/audit/pages/{slug}` | `{ force?, aiRules? }` | `200 { runId, status: "done", cached: true }` if the page hasn't changed since its last audit, else `202` |
| `GET /api/audit/pages/{slug}` | | latest finished run of that page with `result` (AuditResult) |
| `POST /api/audit/url` | `{ url, force?, aiRules? }` | like pages; the URL's owner must be the caller |
| `GET /api/audit/last` | `?full=1` for the result | the last **whole-site** audit (page audits never count) |
| `GET /api/audit/runs?slug=&limit=` | | run history (summaries: status, scores, counts) |
| `GET /api/audit/runs/{runId}` | | `{ status, scores, counts, error?, result: AuditResult \| null }` |

Errors: `401` no/invalid token · `403` not your portfolio · `404` page/user/run not found · `429` more than
`AUDIT_MAX_RUNS_PER_HOUR` (default 20) audits in the last hour · `503` auditor not configured.

`AuditResult` (shape documented in `portfolio-auditor/README.md`): scores (rules, reading & experience, client),
per-page metrics, **per-rule check status** (`pass` → show green, `fail`, `warn`, `tip`, `n/a`), findings with
stable ids and suggestions, the agent's summary and top fixes, and usage (time, tokens).

## Configuration

```
AUDITOR_URL=http://localhost:8787      # where portfolio-auditor's `npm run serve` listens
AUDITOR_SECRET=<same value as the auditor's AUDITOR_SECRET>
# AUDIT_MAX_RUNS_PER_HOUR=20
```

Every audit route sets `maxDuration = 60` (Vercel free plan). **Whole-site audits are split**: the widget calls
`/site` (start), then `/site/{runId}/pages/{slug}` for each page (2 at a time, showing "4/11 pages"), then
`/site/{runId}/finish`. No single request audits the whole site. Page results live in
`portfolio_audits/{uid}/runs/{runId}/pages/{slug}`; a site run expires after 30 min if never finished.

## Storage

`portfolio_audits/{uid}/runs/{runId}`: `{ runId, uid, scope, slug, status, requestedBy, createdAt, finishedAt,
pageUpdatedAt, scores, counts, error?, resultJson }`. Written and read only through the Admin SDK by these routes.
Make sure Firestore security rules don't grant client reads on `portfolio_audits`.

## UI: floating "AI Audit & review" widget

`src/components/audit/AuditWidget.tsx`, mounted once in `src/app/[username]/layout.tsx`, so it is on every page.
A round sparkle button at the bottom-left (next to the sidebar; social links own the bottom-right). It renders
**only** for a logged-in owner of the portfolio being viewed, or a superAdmin (who then audits the viewed
portfolio via `?userId=`). The server enforces the same rule. Hover tooltip: "AI Audit & review".

Click → a small menu (styled like the Next.js dev-tools popover):

| Row | Does | Saved as "last audit"? |
|---|---|---|
| **Start new audit** | whole-site audit (`POST /api/audit/site`) | **yes** |
| **View last audit** | shows the last whole-site audit (`GET /api/audit/last?full=1`); the row shows its date and rules score | n/a |
| **Audit this project** | only on a project page (last path segment matches a nav route); `POST /api/audit/pages/{slug}` | **no**: one-off review; stored with `expireAt` (+24 h) for polling and the unchanged-page cache |

Opening results expands the same panel smoothly (animated width/height) into a large results view with a back
arrow; the report (`AuditReport.tsx`) shows score tiles, headline, top fixes, and each page (worst first) with
stats, check chips (**green ✓ passing**, red ✕, amber !, blue i) and findings with AI suggestions. Audits keep
running if the panel is closed or you navigate within the portfolio (a green dot pulses on the button).

Polling (`src/lib/audit/useAudit.ts`): first check at 15 s, then every 10 s, every 15 s after a minute
(≈ 8–10 requests per audit). Planned: Firestore `onSnapshot` + streamed progress instead of polling.

"Last audit" pointer: `portfolio_audits/{uid}` holds `lastSiteRunId`, `lastSiteRunAt`, `lastSiteScores`,
updated only when a **whole-site** audit finishes. To auto-delete page reviews, add a Firestore **TTL policy** on
the `expireAt` field of the `runs` collection group (Firebase console → Firestore → TTL).

## Rule descriptions (check tooltips)

Each check chip shows what the rule means on hover. New results carry the description in `checks[].description`
(AuditResult ≥ 1.1). For results saved earlier, the UI falls back to `src/lib/audit/rules-catalog.json`, a copy of
the auditor's generated catalogue. **When rules change:** run `npm run rules` in `portfolio-auditor` and copy its
`rules.catalog.json` over this file.

## Production

Starting audits is **enabled in production** (`AUDIT_RUNS_ENABLED = true` in `src/lib/audit/flags.ts`). It needs, on the
portfolio app's Vercel project: `AUDITOR_URL` (the deployed `portfolio-auditor`, e.g. `https://<project>.vercel.app`) and
`AUDITOR_SECRET` (same value as on the auditor). Set the flag to `false` to pause new audits ("Coming soon") without
affecting viewing.
