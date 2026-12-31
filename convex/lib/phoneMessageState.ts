import { type Infer, v } from "convex/values";

/**
 * How far a phone message got. Reports from Sent come late, twice and in any order, so a report only
 * ever moves a message forward.
 */

export const phoneMessageStatusValidator = v.union(
  // Ours, before Sent has it.
  v.literal("queued"),
  v.literal("sending"),
  // Ours, final: a check stopped it, Sent said no, or nobody knows whether it went.
  v.literal("skipped"),
  v.literal("refused"),
  v.literal("unclear"),
  // As Sent reports it.
  v.literal("accepted"),
  v.literal("sent"),
  v.literal("failed"),
  v.literal("delivered"),
  v.literal("read")
);
export type PhoneMessageStatus = Infer<typeof phoneMessageStatusValidator>;

export const phoneEventStatusValidator = v.union(
  v.literal("accepted"),
  v.literal("sent"),
  v.literal("failed"),
  v.literal("delivered"),
  v.literal("read")
);
export type PhoneEventStatus = Infer<typeof phoneEventStatusValidator>;

/** Sent's words for a message we sent, and ours. */
export const SENT_STATUSES: ReadonlyMap<string, PhoneEventStatus> = new Map([
  ["QUEUED", "accepted"],
  ["ROUTED", "accepted"],
  ["SCHEDULED", "accepted"],
  ["SENT", "sent"],
  ["DELIVERED", "delivered"],
  ["READ", "read"],
  ["BLOCKED", "failed"],
  ["CANCELLED", "failed"],
  ["FAILED", "failed"],
  ["FILTERED", "failed"],
]);

/** Delivered beats failed: Sent may try another route after a failure, under the same id. */
const ORDER: readonly PhoneMessageStatus[] = ["accepted", "sent", "failed", "delivered", "read"];

export interface PhoneMessageProgress {
  failedAt?: number;
  /** After `failedAt`, Sent said it is trying again. */
  retriedAt?: number;
  status: PhoneMessageStatus;
  /** Sent's time for the latest news we have. */
  statusAt?: number;
}

/** What a report changes, or null when it is a repeat or old news. */
export function afterPhoneEvent(
  current: PhoneMessageProgress,
  event: { at: number; status: PhoneEventStatus }
): PhoneMessageProgress | null {
  const rank = ORDER.indexOf(current.status);
  const known = current.statusAt ?? 0;
  if (rank < 0) {
    return null;
  }
  if (event.status === "failed") {
    const repeat = current.failedAt === event.at;
    // A failure older than the latest news was already overcome by another route.
    return rank > ORDER.indexOf("failed") || event.at < known || repeat
      ? null
      : { failedAt: event.at, retriedAt: undefined, status: "failed", statusAt: event.at };
  }
  if (ORDER.indexOf(event.status) > rank) {
    return { ...current, status: event.status, statusAt: Math.max(known, event.at) };
  }
  if (event.at <= known) {
    return null;
  }
  return current.status === "failed"
    ? { ...current, retriedAt: event.at, statusAt: event.at }
    : { ...current, statusAt: event.at };
}
