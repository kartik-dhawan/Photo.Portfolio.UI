const BASE = "/api/routes";

export const API_ROUTES = {
  list: (userId: string) => `${BASE}?userId=${userId}`,
  create: BASE,
  update: (id: string) => `${BASE}/update/${id}`,
  delete: (id: string) => `${BASE}/delete/${id}`,
} as const;

const CONTENT_BASE = "/api/content";

export const CONTENT_API_ROUTES = {
  get: (slug: string, userId: string) => `${CONTENT_BASE}/${slug}?userId=${userId}`,
  save: (slug: string) => `${CONTENT_BASE}/${slug}`,
  settings: (slug: string) => `${CONTENT_BASE}/${slug}/settings`,
  upload: `${CONTENT_BASE}/upload`,
  uploadSignature: `${CONTENT_BASE}/upload-signature`,
  deleteMedia: `${CONTENT_BASE}/delete-media`,
  allBrands: (userId: string) => `${CONTENT_BASE}/brands?userId=${userId}`,
  collections: (userId: string) => `${CONTENT_BASE}/collections?userId=${userId}`,
} as const;

export const SETTINGS_API_ROUTES = {
  get: (userId: string) => `/api/settings?userId=${userId}`,
  update: `/api/settings`,
} as const;

const AUDIT_BASE = "/api/audit";
const asUser = (userId?: string) => (userId ? `?userId=${userId}` : "");

export const AUDIT_API_ROUTES = {
  site: (userId?: string) => `${AUDIT_BASE}/site${asUser(userId)}`,
  page: (slug: string, userId?: string) => `${AUDIT_BASE}/pages/${slug}${asUser(userId)}`,
  runs: (userId?: string) => `${AUDIT_BASE}/runs${asUser(userId)}`,
  run: (runId: string, userId?: string) => `${AUDIT_BASE}/runs/${runId}${asUser(userId)}`,
  sitePage: (runId: string, slug: string, userId?: string) => `${AUDIT_BASE}/site/${runId}/pages/${slug}${asUser(userId)}`,
  siteFinish: (runId: string, userId?: string) => `${AUDIT_BASE}/site/${runId}/finish${asUser(userId)}`,
  last: (userId?: string, full = false) => `${AUDIT_BASE}/last${userId ? `?userId=${userId}${full ? "&full=1" : ""}` : full ? "?full=1" : ""}`,
} as const;
