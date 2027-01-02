import { makeFunctionReference } from "convex/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx } from "./_generated/server";
import {
  optOutForSent,
  recordPhoneStop,
  refusedForKnownStop,
  scheduleContactSync,
  withKeptStop,
} from "./lib/customerPhoneConsent";
import { phoneMessageContent } from "./lib/customerPhoneMessageContent";
import {
  PHONE_RECOVERY_MS,
  phoneMessagesOff,
  schedulePhoneDispatch,
  schedulePhoneRecovery,
} from "./lib/customerPhoneOutbox";
import { phoneChannelValidator, phoneTemplateValidator } from "./lib/customerPhoneTables";
import { hashTripInviteToken } from "./lib/customerTripInvites";
import { afterPhoneEvent, phoneEventStatusValidator } from "./lib/phoneMessageState";
import { sentSettings } from "./lib/sentSettings";

/**
 * Sending phone messages and following them (docs/CUSTOMER_PHONE_MESSAGES.md). A message leaves at
 * most once: only a waiting one can be claimed, and one whose fate is unknown never waits again.
 */

type Message = Doc<"customerPhoneMessages">;

const dropEarlyEventRef = makeFunctionReference<
  "mutation",
  { eventId: Id<"customerPhoneMessageEvents"> },
  null
>("customerPhoneMessages:dropEarlyEvent");

/** As in Sent's guide for paid messages. */
const MAX_ATTEMPTS = 3;
/** As for emails: an invite that could not leave for a day is dropped, not sent late. */
const MAX_WAIT_MS = 24 * 60 * 60 * 1000;
const EARLY_EVENT_KEPT_MS = 7 * 24 * 60 * 60 * 1000;
const EARLY_EVENT_LIMIT = 50;
/** Sent's code for "this person opted out". */
const OPTED_OUT = "BUSINESS_004";

async function endMessage(
  ctx: MutationCtx,
  message: Message,
  status: "refused" | "skipped" | "unclear",
  failureCode: string
) {
  await ctx.db.patch("customerPhoneMessages", message._id, {
    failureCode,
    leaseExpiresAt: undefined,
    status,
    updatedAt: Date.now(),
  });
}

/** Everything that may have changed since the message was queued, checked right before it leaves. */
async function readyToSend(ctx: MutationCtx, message: Message, now: number) {
  if (now >= message.createdAt + MAX_WAIT_MS) {
    return { failure: "waited_too_long" };
  }
  const off = await phoneMessagesOff(ctx, now, message.template);
  if (off) {
    return { failure: off };
  }
  const contact = message.contactId
    ? await ctx.db.get("customerPhoneContacts", message.contactId)
    : null;
  if (!contact) {
    return { failure: "contact_deleted" };
  }
  const content = await phoneMessageContent(ctx, message, await withKeptStop(ctx, contact));
  return content.failure === null ? { ...content, contact } : content;
}

/**
 * What the request says besides the number, which was checked already: a retry may not differ from
 * the first try, or Sent's key no longer protects it. The secret part is in it, so the digest gives
 * nothing away.
 */
async function digestOfRequest(
  template: Message["template"],
  parameters: Record<string, string>,
  secret: string
) {
  const { apiKey: _apiKey, ...settings } = sentSettings(process.env, template) ?? { apiKey: "" };
  return await hashTripInviteToken(JSON.stringify([settings, parameters, secret]));
}

/** Hands a waiting message to one worker, with what it says, or ends it with the reason. */
export const claim = internalMutation({
  args: { messageId: v.id("customerPhoneMessages") },
  handler: async (ctx, { messageId }) => {
    const message = await ctx.db.get("customerPhoneMessages", messageId);
    const now = Date.now();
    if (message?.status !== "queued" || message.nextAttemptAt > now) {
      return null;
    }
    const ready = await readyToSend(ctx, message, now);
    if (ready.failure !== null) {
      await endMessage(ctx, message, "skipped", ready.failure);
      return null;
    }
    const { contact, parameters, secret } = ready;
    const attempt = message.attempts + 1;
    const requestDigest = await digestOfRequest(message.template, parameters, secret);
    if (message.requestDigest !== undefined && message.requestDigest !== requestDigest) {
      await endMessage(ctx, message, "skipped", "changed_before_retry");
      return null;
    }
    await ctx.db.patch("customerPhoneMessages", messageId, {
      attempts: attempt,
      leaseExpiresAt: now + PHONE_RECOVERY_MS,
      leftAt: now,
      requestDigest,
      status: "sending",
      stopNotLifted: optOutForSent(contact) === false,
      updatedAt: now,
    });
    await ctx.db.patch("customerPhoneContacts", contact._id, {
      channel: message.channel,
      firstMessagedAt: contact.firstMessagedAt ?? now,
      updatedAt: now,
    });
    return {
      attempt,
      channel: message.channel,
      codeId: message.codeId,
      inviteId: message.inviteId,
      parameters,
      template: message.template,
      to: contact.phone,
    };
  },
  returns: v.union(
    v.null(),
    v.object({
      attempt: v.number(),
      channel: phoneChannelValidator,
      codeId: v.optional(v.id("customerPhoneCodes")),
      inviteId: v.optional(v.id("customerTripInvites")),
      parameters: v.record(v.string(), v.string()),
      template: phoneTemplateValidator,
      to: v.string(),
    })
  ),
});

async function applyEvent(
  ctx: MutationCtx,
  message: Message,
  event: Pick<Doc<"customerPhoneMessageEvents">, "at" | "reasonCode" | "status">
) {
  const next = afterPhoneEvent(message, event);
  if (!next) {
    return message;
  }
  const failed = next.status === "failed";
  const news = event.status === "failed" ? (event.reasonCode ?? "no_reason_given") : undefined;
  const patch = {
    failedAt: next.failedAt,
    failureCode: failed ? (news ?? message.failureCode) : undefined,
    retriedAt: next.retriedAt,
    status: next.status,
    statusAt: next.statusAt,
    updatedAt: Date.now(),
  };
  await ctx.db.patch("customerPhoneMessages", message._id, patch);
  if (news === OPTED_OUT && message.contactId) {
    const contact = await ctx.db.get("customerPhoneContacts", message.contactId);
    // Otherwise they told Sent to stop, and that report never reached us.
    if (contact && !refusedForKnownStop(contact, message)) {
      await recordPhoneStop(ctx, {
        at: event.at,
        channel: message.channel,
        phone: contact.phone,
        place: "sent_contact",
        wording: "keyword",
      });
    }
  }
  return { ...message, ...patch };
}

async function acceptMessage(ctx: MutationCtx, message: Message, providerMessageId: string) {
  await ctx.db.patch("customerPhoneMessages", message._id, {
    failureCode: undefined,
    leaseExpiresAt: undefined,
    providerMessageId,
    status: "accepted",
    updatedAt: Date.now(),
  });
  const early = await ctx.db
    .query("customerPhoneMessageEvents")
    .withIndex("by_providerMessageId", (q) => q.eq("providerMessageId", providerMessageId))
    .take(EARLY_EVENT_LIMIT);
  let current: Message = { ...message, failureCode: undefined, status: "accepted" };
  for (const event of early.sort((left, right) => left.at - right.at)) {
    // biome-ignore lint/performance/noAwaitInLoops: each report builds on the one before it
    current = await applyEvent(ctx, current, event);
    await ctx.db.delete("customerPhoneMessageEvents", event._id);
  }
  const contact = message.contactId
    ? await ctx.db.get("customerPhoneContacts", message.contactId)
    : null;
  if (contact) {
    await scheduleContactSync(ctx, contact);
  }
}

const outcomeValidator = v.union(
  v.object({ kind: v.literal("accepted"), providerMessageId: v.string() }),
  v.object({ kind: v.literal("refused"), reason: v.string() }),
  v.object({ kind: v.literal("sandbox") }),
  v.object({ kind: v.literal("try_later"), reason: v.string(), retryAfterMs: v.number() }),
  v.object({ kind: v.literal("unclear"), reason: v.string() })
);

/** What came of one attempt. */
export const complete = internalMutation({
  args: {
    attempt: v.number(),
    messageId: v.id("customerPhoneMessages"),
    outcome: outcomeValidator,
  },
  handler: async (ctx, { attempt, messageId, outcome }) => {
    const message = await ctx.db.get("customerPhoneMessages", messageId);
    // A worker that reports after it was given up on still knows better.
    const open = message?.status === "sending" || message?.status === "unclear";
    if (!(message && open) || message.attempts !== attempt) {
      return null;
    }
    switch (outcome.kind) {
      case "accepted":
        await acceptMessage(ctx, message, outcome.providerMessageId);
        break;
      case "sandbox":
        await endMessage(ctx, message, "skipped", "sandbox");
        break;
      case "try_later":
        if (message.status === "sending" && attempt < MAX_ATTEMPTS) {
          await ctx.db.patch("customerPhoneMessages", messageId, {
            failureCode: outcome.reason,
            leaseExpiresAt: undefined,
            nextAttemptAt: Date.now() + outcome.retryAfterMs,
            status: "queued",
            updatedAt: Date.now(),
          });
          await schedulePhoneDispatch(ctx, messageId, outcome.retryAfterMs);
        } else {
          await endMessage(ctx, message, "refused", outcome.reason);
        }
        break;
      default:
        await endMessage(ctx, message, outcome.kind, outcome.reason);
    }
    return null;
  },
  returns: v.null(),
});

/** Starts a message nobody picked up. One whose worker went quiet may have left, so it ends. */
export const recover = internalMutation({
  args: { messageId: v.id("customerPhoneMessages") },
  handler: async (ctx, { messageId }) => {
    const message = await ctx.db.get("customerPhoneMessages", messageId);
    const now = Date.now();
    if (message?.status === "sending" && (message.leaseExpiresAt ?? 0) <= now) {
      await endMessage(ctx, message, "unclear", "worker_went_quiet");
      return null;
    }
    if (message?.status === "queued" && message.nextAttemptAt <= now) {
      await schedulePhoneDispatch(ctx, messageId);
    }
    if (message?.status === "queued" || message?.status === "sending") {
      await schedulePhoneRecovery(ctx, messageId);
    }
    return null;
  },
  returns: v.null(),
});

const eventFields = {
  at: v.number(),
  providerMessageId: v.string(),
  reasonCode: v.optional(v.string()),
  status: phoneEventStatusValidator,
  webhookId: v.string(),
};

async function keepEarlyEvent(
  ctx: MutationCtx,
  event: Omit<Doc<"customerPhoneMessageEvents">, "_creationTime" | "_id">
) {
  const kept = await ctx.db
    .query("customerPhoneMessageEvents")
    .withIndex("by_webhookId", (q) => q.eq("webhookId", event.webhookId))
    .first();
  if (kept) {
    return;
  }
  const eventId: Id<"customerPhoneMessageEvents"> = await ctx.db.insert(
    "customerPhoneMessageEvents",
    event
  );
  await ctx.scheduler.runAfter(EARLY_EVENT_KEPT_MS, dropEarlyEventRef, { eventId });
}

/** A report from Sent. It can beat our own record of the message, and then waits for it. */
export const applyReport = internalMutation({
  args: eventFields,
  handler: async (ctx, event) => {
    const message = await ctx.db
      .query("customerPhoneMessages")
      .withIndex("by_providerMessageId", (q) => q.eq("providerMessageId", event.providerMessageId))
      .unique();
    if (message) {
      await applyEvent(ctx, message, event);
    } else {
      await keepEarlyEvent(ctx, event);
    }
    return null;
  },
  returns: v.null(),
});

export const dropEarlyEvent = internalMutation({
  args: { eventId: v.id("customerPhoneMessageEvents") },
  handler: async (ctx, { eventId }) => {
    if (await ctx.db.get("customerPhoneMessageEvents", eventId)) {
      await ctx.db.delete("customerPhoneMessageEvents", eventId);
    }
    return null;
  },
  returns: v.null(),
});
