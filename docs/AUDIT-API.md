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
| `POST /api/audit/site` | `{ aiRules? }` | `202 { runId, status: "running", poll }` |
| `POST /api/audit/pages/{slug}` | `{ force?, aiRules? }` | `200 { runId, status: "done", cached: true }` if the page hasn't changed since its last audit, else `202` |
| `GET /api/audit/pages/{slug}` | | latest finished run of that page with `result` (AuditResult) |
| `POST /api/audit/url` | `{ url, force?, aiRules? }` | like pages; the URL's owner must be the caller |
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

`maxDuration = 300` on the routes that start audits (a whole-site audit takes ~2 min on the free Gemini tier).

## Storage

`portfolio_audits/{uid}/runs/{runId}`: `{ runId, uid, scope, slug, status, requestedBy, createdAt, finishedAt,
pageUpdatedAt, scores, counts, error?, resultJson }`. Written and read only through the Admin SDK by these routes.
Make sure Firestore security rules don't grant client reads on `portfolio_audits`.

## UI

`src/components/audit/AuditButton.tsx` sits in the home hero (`src/app/[username]/page.tsx`, under the brands
strip). It renders **only** when someone is logged in **and** viewing their own portfolio (or is a superAdmin,
in which case it audits the portfolio being viewed via `?userId=`). The server enforces the same rule.

- **Audit portfolio** → `POST /api/audit/site`, then polls `GET /api/audit/runs/{runId}` every 4 s (shows elapsed time).
- **Last audit** → opens the most recent finished result without re-running.
- Results open in a modal (`AuditReport.tsx`): score tiles (rules, reading & experience, client appeal),
  the headline and top fixes, then each page (worst first; click to expand) with its stats, every check as a
  chip (**green ✓ passing**, red ✕ failing, amber ! warning, blue i tip) and findings with AI suggestions.
- Client-side types: `src/lib/audit/types.ts` (mirror of the auditor's AuditResult v1.0).
