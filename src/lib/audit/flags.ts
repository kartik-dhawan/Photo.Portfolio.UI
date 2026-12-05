/**
 * Starting new audits ("Start new audit" / "Audit this project").
 * Enabled everywhere now that the auditor service is deployed (Vercel, AUDITOR_URL / AUDITOR_SECRET).
 * To pause it again, set this to false: the buttons show "Coming soon" and the API returns 503,
 * while viewing the last audit and review mode keep working.
 */
export const AUDIT_RUNS_ENABLED = true;

/** Client: enables the widget's run buttons. */
export const AUDIT_RUN_ENABLED_CLIENT = AUDIT_RUNS_ENABLED;

/** Server: enforced by the API routes that start audits (they still need AUDITOR_URL / AUDITOR_SECRET). */
export const auditRunEnabledServer = () => AUDIT_RUNS_ENABLED;
