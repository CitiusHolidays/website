"use node";

import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction } from "./_generated/server";
import { emailedInviteToken } from "./lib/customerTripInvites";
import { sendSentMessage } from "./lib/sentApi";
import { sentSettings } from "./lib/sentSettings";
import { withInviteCode } from "./lib/tripInviteMessage";

/** One attempt at one message. A second worker finds it claimed and does nothing. */
export const dispatch = internalAction({
  args: { messageId: v.id("customerPhoneMessages") },
  handler: async (ctx, { messageId }): Promise<null> => {
    const settings = sentSettings();
    const job = await ctx.runMutation(internal.customerPhoneMessages.claim, { messageId });
    if (!(settings && job)) {
      return null;
    }
    const token = await emailedInviteToken(process.env.BETTER_AUTH_SECRET ?? "", job.inviteId);
    const outcome = await sendSentMessage(settings, {
      channel: job.channel,
      idempotencyKey: `citius-${messageId}`,
      parameters: withInviteCode(job.parameters, token),
      to: job.to,
    });
    await ctx.runMutation(internal.customerPhoneMessages.complete, {
      attempt: job.attempt,
      messageId,
      outcome:
        outcome.kind === "accepted" && settings.sandbox ? { kind: "sandbox" as const } : outcome,
    });
    return null;
  },
  returns: v.null(),
});
