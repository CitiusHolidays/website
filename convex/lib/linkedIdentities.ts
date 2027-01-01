import type { MutationCtx, QueryCtx } from "../_generated/server";

const LINK_LIMIT = 50;

/** A canonical id is `issuer|subject`; the Better Auth user id is the subject. */
export function betterAuthUserId(authUserId: string) {
  return authUserId.includes("|") ? authUserId.slice(authUserId.lastIndexOf("|") + 1) : authUserId;
}

/**
 * Every id a stored sign-in id answers to: itself, its Better Auth user, and the canonical and
 * legacy ids linked to it. For the person making a request, use `authorizedCustomerIdentityIds`.
 */
export async function linkedIdentities(ctx: MutationCtx | QueryCtx, authUserId: string) {
  const [asCanonical, asLegacy] = await Promise.all([
    ctx.db
      .query("authIdentityLinks")
      .withIndex("by_canonicalAuthUserId", (q) => q.eq("canonicalAuthUserId", authUserId))
      .take(LINK_LIMIT),
    ctx.db
      .query("authIdentityLinks")
      .withIndex("by_legacyAuthUserId", (q) => q.eq("legacyAuthUserId", authUserId))
      .take(LINK_LIMIT),
  ]);
  const links = [...asCanonical, ...asLegacy];
  const ids = new Set([authUserId, betterAuthUserId(authUserId)]);
  for (const link of links) {
    ids.add(link.canonicalAuthUserId);
    ids.add(link.legacyAuthUserId);
  }
  return { ids: Array.from(ids), links };
}
