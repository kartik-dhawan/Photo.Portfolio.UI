/**
 * Starting new audits is local-only for now: enabled in `next dev`, disabled ("Coming soon") in production
 * builds until the auditor service is deployed. Viewing the last audit and review mode work everywhere.
 * NODE_ENV is inlined at build time, so this is the same check on the client and the server.
 */
export const IS_LOCAL = process.env.NODE_ENV === "development";

/** Client: enables the widget's run buttons. */
export const AUDIT_RUN_ENABLED_CLIENT = IS_LOCAL;

/** Server: enforced by the API routes that start audits. */
export const auditRunEnabledServer = () => IS_LOCAL;
