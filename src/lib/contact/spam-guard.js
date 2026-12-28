/** Minimum seconds between form load and submit (bots submit instantly). */
export const MIN_FORM_SECONDS = 3;

/** Reject stale timing tokens (replay / scraped payloads). */
const MAX_FORM_AGE_MS = 24 * 60 * 60 * 1000;

/** Whole phrases of a sales pitch. A word a traveller may write, like casino or forex, isn't one. */
const SPAM_KEYWORDS = [
  "seo services",
  "search engine optimization",
  "guest post",
  "backlink",
  "cryptocurrency",
  "bitcoin",
  "forex trading",
  "forex signals",
  "online casino",
  "casino bonus",
  "viagra",
  "cialis",
  "weight loss pill",
  "web design services",
  "digital marketing services",
  "increase your traffic",
  "rank on google",
  "link building",
];

const URL_PATTERN = /https?:\/\/|www\./gi;
const SPAM_KEYWORD_PATTERN = new RegExp(
  `\\b(?:${SPAM_KEYWORDS.map((keyword) => keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?:s|ing)?\\b`,
  "i"
);

/**
 * @param {Request} request
 * @returns {string}
 */
export function getClientIp(request) {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    return forwarded.split(",")[0].trim();
  }
  return request.headers.get("x-real-ip") || "unknown";
}

/**
 * @param {string | null} value
 * @returns {string}
 */
function originFromHeader(value) {
  if (!value) {
    return "";
  }
  try {
    return new URL(value).origin;
  } catch {
    return "";
  }
}

/**
 * @param {Request} request
 * @returns {boolean}
 */
export function isAllowedSiteOrigin(request) {
  if (process.env.NODE_ENV !== "production") {
    return true;
  }

  let allowedOrigin;
  try {
    allowedOrigin = resolveAuthOrigin(process.env);
  } catch {
    return false;
  }

  const origin = request.headers.get("origin");
  const referer = request.headers.get("referer");

  return originFromHeader(origin) === allowedOrigin || originFromHeader(referer) === allowedOrigin;
}

/**
 * @param {number | string | undefined} formLoadedAt
 * @returns {{ ok: true } | { ok: false; reason: string }}
 */
export function validateFormTiming(formLoadedAt) {
  const loadedAt = Number(formLoadedAt);
  if (!Number.isFinite(loadedAt) || loadedAt <= 0) {
    return { ok: false, reason: "invalid_timing" };
  }

  const ageMs = Date.now() - loadedAt;
  // A time still to come means the visitor's clock runs ahead of ours, so it can't tell their speed.
  if (ageMs >= 0 && ageMs < MIN_FORM_SECONDS * 1000) {
    return { ok: false, reason: "too_fast" };
  }
  if (Math.abs(ageMs) > MAX_FORM_AGE_MS) {
    return { ok: false, reason: "expired" };
  }

  return { ok: true };
}

/**
 * @param {string | undefined} honeypot
 * @returns {boolean} true if submission looks like a bot
 */
export function isHoneypotTripped(honeypot) {
  return Boolean(honeypot && String(honeypot).trim().length > 0);
}

/**
 * Heuristic spam scoring for messages that bypass CAPTCHA farms.
 *
 * @param {{ name: string; email: string; subject: string; message: string }} fields
 * @returns {{ spam: boolean; reason?: string }}
 */
export function detectSpamContent({ name, email, subject, message }) {
  const combined = `${name} ${email} ${subject} ${message}`.toLowerCase();

  if (SPAM_KEYWORD_PATTERN.test(combined)) {
    return { reason: "keyword", spam: true };
  }

  const urlMatches = message.match(URL_PATTERN) || [];
  if (urlMatches.length >= 2) {
    return { reason: "urls", spam: true };
  }

  if (message.length > 80 && message === message.toUpperCase()) {
    return { reason: "shouting", spam: true };
  }

  return { spam: false };
}

import { resolveAuthOrigin } from "@convex/lib/authOriginPolicy";
