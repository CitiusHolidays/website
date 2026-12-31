"use node";

import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction } from "./_generated/server";
import { phoneCodeFor } from "./lib/customerPhoneCode";
import { emailedInviteToken } from "./lib/customerTripInvites";
import { sendSentMessage } from "./lib/sentApi";
import { sentSettings } from "./lib/sentSettings";
import { withInviteCode } from "./lib/tripInviteMessage";

/** Adds what is never stored: an invite's link, or a code. */
async function withSecret({
  codeId,
  inviteId,
  parameters,
}: {
  codeId?: string;
  inviteId?: string;
  parameters: Record<string, string>;
}) {
  const secret = process.env.BETTER_AUTH_SECRET ?? "";
  if (inviteId) {
    return withInviteCode(parameters, await emailedInviteToken(secret, inviteId));
  }
  return codeId ? { ...parameters, code: await phoneCodeFor(secret, codeId) } : parameters;
}

/** One attempt at one message. A second worker finds it claimed and does nothing. */
export const dispatch = internalAction({
  args: { messageId: v.id("customerPhoneMessages") },
  handler: async (ctx, { messageId }): Promise<null> => {
    const job = await ctx.runMutation(internal.customerPhoneMessages.claim, { messageId });
    const settings = job && sentSettings(process.env, job.template);
    if (!settings) {
      return null;
    }
    const outcome = await sendSentMessage(settings, {
      channel: job.channel,
      idempotencyKey: `citius-${messageId}`,
      parameters: await withSecret(job),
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
