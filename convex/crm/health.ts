import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { type QueryCtx, query } from "../_generated/server";
import { requireOperationalAdmin } from "./lib/operationalAdminAccess";

/**
 * How sign-in emails and AI answers have gone, for an Admin. It counts records that hold no
 * address, link, question or answer, and gives out no identifier. No record means unknown, never
 * "all well": the page has nothing to say about a time nobody wrote down.
 */

const WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_ROWS = 2000;

const REASONS = [
  "network_error",
  "operator_suppressed",
  "provider_not_configured",
  "provider_rejected",
  "provider_unavailable",
  "rate_limited",
  "token_expired",
] as const;
type Reason = (typeof REASONS)[number] | "never_finished" | "unknown";

const reasonValidator = v.union(
  v.literal("network_error"),
  v.literal("operator_suppressed"),
  v.literal("provider_not_configured"),
  v.literal("provider_rejected"),
  v.literal("provider_unavailable"),
  v.literal("rate_limited"),
  v.literal("token_expired"),
  v.literal("never_finished"),
  v.literal("unknown")
);
const purposeValidator = v.union(
  v.literal("password_reset"),
  v.literal("verification"),
  v.literal("account_deleted")
);

type EmailRow = Doc<"authEmailDeliveries">;
type AnswerRow = Doc<"aiTelemetry">;

const isUnfinished = ({ status }: EmailRow) =>
  status === "queued" || status === "sending" || status === "retrying";

/** Why an email did not go out, or null when it went or is still on its way. */
function whyNotSent(row: EmailRow, at: number): Reason | null {
  if (row.status === "sent") {
    return null;
  }
  if (isUnfinished(row)) {
    return row.expiresAt < at ? "never_finished" : null;
  }
  return REASONS.find((reason) => reason === row.failureCode) ?? "unknown";
}

function emailHealth(rows: EmailRow[], at: number) {
  const groups = new Map<
    string,
    { count: number; lastAt: number; purpose: EmailRow["purpose"]; reason: Reason }
  >();
  let notSent = 0;
  for (const row of rows) {
    const reason = whyNotSent(row, at);
    if (reason) {
      notSent += 1;
      const key = `${reason}:${row.purpose}`;
      const group = groups.get(key);
      groups.set(key, {
        count: (group?.count ?? 0) + 1,
        lastAt: Math.max(group?.lastAt ?? 0, row.updatedAt),
        purpose: row.purpose,
        reason,
      });
    }
  }
  const sent = rows.filter(({ status }) => status === "sent").length;
  return {
    failures: [...groups.values()].sort((left, right) => right.lastAt - left.lastAt),
    notSent,
    sent,
    waiting: rows.length - sent - notSent,
  };
}

/** The value that this share of the answers stayed at or under. */
function percentile(sorted: number[], share: number) {
  return sorted.length > 0 ? sorted[Math.ceil(sorted.length * share) - 1] : null;
}

/**
 * No page shows these any more. A Health page left open since before that still does, and stops
 * working without them. With zeros it says "Unknown". They can go one release later.
 */
const NO_FACTS_COUNT = { withFacts: 0, withoutFacts: 0 };

function answerHealth(all: AnswerRow[], feature: AnswerRow["feature"]) {
  const rows = all.filter((row) => row.feature === feature);
  const finished = rows.filter(({ terminalState }) => terminalState === "completed");
  const times = finished.map(({ latencyMs }) => latencyMs).sort((left, right) => left - right);
  return {
    failed: rows.filter(({ terminalState }) => terminalState === "failed").length,
    feature,
    finished: finished.length,
    lastAt: rows.length > 0 ? rows[0].createdAt : null,
    slowMs: percentile(times, 0.9),
    stopped: rows.filter(({ terminalState }) => terminalState === "interrupted").length,
    typicalMs: percentile(times, 0.5),
    ...NO_FACTS_COUNT,
  };
}

const readEmails = (ctx: QueryCtx, since: number) =>
  ctx.db
    .query("authEmailDeliveries")
    .withIndex("by_updatedAt", (q) => q.gte("updatedAt", since))
    .order("desc")
    .take(MAX_ROWS + 1);

const readAnswers = (ctx: QueryCtx, since: number) =>
  ctx.db
    .query("aiTelemetry")
    .withIndex("by_creation_time", (q) => q.gte("_creationTime", since))
    .order("desc")
    .take(MAX_ROWS + 1);

export const lastWeek = query({
  args: { at: v.number() },
  handler: async (ctx, { at }) => {
    await requireOperationalAdmin(ctx);
    const since = at - WINDOW_MS;
    const [emails, answers] = await Promise.all([readEmails(ctx, since), readAnswers(ctx, since)]);
    const answerRows = answers.slice(0, MAX_ROWS);
    return {
      answers: (["concierge", "journeyPlanner"] as const).map((feature) =>
        answerHealth(answerRows, feature)
      ),
      answersComplete: answers.length <= MAX_ROWS,
      emails: emailHealth(emails.slice(0, MAX_ROWS), at),
      emailsComplete: emails.length <= MAX_ROWS,
    };
  },
  returns: v.object({
    answers: v.array(
      v.object({
        failed: v.number(),
        feature: v.union(v.literal("concierge"), v.literal("journeyPlanner")),
        finished: v.number(),
        lastAt: v.union(v.null(), v.number()),
        slowMs: v.union(v.null(), v.number()),
        stopped: v.number(),
        typicalMs: v.union(v.null(), v.number()),
        withFacts: v.number(),
        withoutFacts: v.number(),
      })
    ),
    answersComplete: v.boolean(),
    emails: v.object({
      failures: v.array(
        v.object({
          count: v.number(),
          lastAt: v.number(),
          purpose: purposeValidator,
          reason: reasonValidator,
        })
      ),
      notSent: v.number(),
      sent: v.number(),
      waiting: v.number(),
    }),
    emailsComplete: v.boolean(),
  }),
});
