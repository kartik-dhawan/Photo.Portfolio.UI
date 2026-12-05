import { getAdminDb } from "@/firebase/admin";

/**
 * Builds the snapshot the portfolio auditor reads, for ONE user (and optionally ONE page).
 * Public fields only: what a visitor of the site can already see. Never email, uid, role or userId.
 * Mirrors portfolio-auditor/scripts/export-snapshot.ts.
 */

const PROFILE_FIELDS = ["username", "displayName", "tagline", "heroTitle", "heroSubtitle", "aboutText", "socials", "themeId"];
const SECTION_FIELDS = ["route", "label", "sectionName", "hidden", "order", "pinned", "hideFromHome", "excludeFromGallery", "isNotLink"];
const PAGE_FIELDS = ["slug", "blocks", "brands", "tags", "filmedAt", "sectionNames", "createdAt", "updatedAt"];

function pick(o: Record<string, unknown> | undefined, keys: string[]) {
  return Object.fromEntries(keys.filter((k) => o?.[k] !== undefined).map((k) => [k, o![k]]));
}

const slugOf = (route: unknown) => String(route ?? "").replace(/^\//, "");

export interface AuditSnapshot {
  exportedAt: string;
  source: string;
  site: { baseUrl: string | null; username: string | null };
  profile: Record<string, unknown>;
  sections: Record<string, unknown>[];
  pages: Record<string, unknown>[];
  partial?: boolean;
}

export class NotFoundError extends Error {}

/** Whole site (scope "site") or a single page (scope "page"; ~3 Firestore reads). */
/** `origin`: the site the request came from (localhost / staging / production), used for page links in the result. */
export async function buildSnapshot(uid: string, slug?: string, origin?: string): Promise<AuditSnapshot> {
  const db = getAdminDb();
  const userDoc = await db.collection("users").doc(uid).get();
  if (!userDoc.exists) throw new NotFoundError("user not found");
  const profile = pick(userDoc.data(), PROFILE_FIELDS);

  let sectionDocs, pageDocs;
  if (slug) {
    const [routes, content] = await Promise.all([
      db.collection("portfolio_routes").where("userId", "==", uid).where("route", "==", `/${slug}`).limit(1).get(),
      db.collection("portfolio_content").doc(`${uid}_${slug}`).get(),
    ]);
    if (!content.exists) throw new NotFoundError(`page "${slug}" not found`);
    sectionDocs = routes.docs;
    pageDocs = [content];
  } else {
    const [routes, content] = await Promise.all([
      db.collection("portfolio_routes").where("userId", "==", uid).get(),
      db.collection("portfolio_content").where("userId", "==", uid).get(),
    ]);
    sectionDocs = routes.docs;
    pageDocs = content.docs;
  }

  return {
    exportedAt: new Date().toISOString(),
    source: `firestore (api, ${slug ? `page ${slug}` : "site"})`,
    site: { baseUrl: origin ?? process.env.NEXT_PUBLIC_SITE_URL ?? null, username: (profile.username as string) ?? null },
    profile,
    sections: sectionDocs
      .map((d) => ({ id: d.id, ...pick(d.data(), SECTION_FIELDS) }))
      .sort((a, b) => Number((a as { order?: number }).order ?? 0) - Number((b as { order?: number }).order ?? 0)),
    pages: pageDocs.map((d) => pick(d.data(), PAGE_FIELDS)),
    ...(slug ? { partial: true } : {}),
  };
}

/** Resolve a public portfolio URL to { username, slug }. Accepts /<username>/<slug> or /<slug> (default user). */
export async function resolvePageUrl(rawUrl: string): Promise<{ uid: string; slug: string }> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new NotFoundError("not a valid URL");
  }
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts[0] === "sec" || parts.includes("sec")) throw new NotFoundError("section listing pages can't be audited; use a project page URL");
  const db = getAdminDb();
  const lookup = async (username: string) => {
    const doc = await db.collection("usernames").doc(username.toLowerCase()).get();
    return doc.exists ? (doc.data()!.userId as string) : null;
  };
  if (parts.length >= 2) {
    const uid = await lookup(parts[0]);
    if (uid) return { uid, slug: parts[1] };
  }
  if (parts.length >= 1) {
    // Custom domains and the main domain serve one user's portfolio at the root.
    const domainMap = safeJson(process.env.NEXT_PUBLIC_DOMAIN_MAP);
    const username = domainMap[url.host] ?? process.env.NEXT_PUBLIC_DEFAULT_USERNAME ?? "kartik";
    const uid = await lookup(username);
    if (uid) return { uid, slug: parts[parts.length - 1] };
  }
  throw new NotFoundError("could not work out whose page this URL is");
}

function safeJson(s?: string): Record<string, string> {
  try {
    return s ? JSON.parse(s) : {};
  } catch {
    return {};
  }
}

export { slugOf };

/** Pages a whole-site audit covers: visible nav sections that have content. */
export function auditablePageSlugs(snapshot: AuditSnapshot): string[] {
  const withContent = new Set(snapshot.pages.map((p) => p.slug as string));
  return snapshot.sections
    .filter((s) => !s.hidden && !s.isNotLink && withContent.has(slugOf(s.route)))
    .map((s) => slugOf(s.route));
}
