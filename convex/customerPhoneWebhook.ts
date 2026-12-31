import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";
import { readBoundedBody } from "./lib/boundedBody";
import { readPhoneNumber } from "./lib/phoneNumber";
import { sentWebhookSecret } from "./lib/sentSettings";
import { isSentSignature, readSentEvent } from "./lib/sentWebhook";

const MAX_BODY_BYTES = 64 * 1024;

const answer = (status: number) =>
  new Response(null, { headers: { "Cache-Control": "no-store" }, status });

/**
 * What Sent.dm reports about messages and stops. It keeps working while phone messages are switched
 * off, so a late failure or a stop still counts. Sent repeats a report until it gets a 2xx.
 */
export const sentWebhook = httpAction(async (ctx, request) => {
  const secret = sentWebhookSecret();
  if (!secret) {
    return answer(404);
  }
  const id = request.headers.get("webhook-id") ?? "";
  const signature = request.headers.get("webhook-signature") ?? "";
  const timestamp = request.headers.get("webhook-timestamp") ?? "";
  if (!(id && signature && timestamp)) {
    return answer(400);
  }
  const blob = await readBoundedBody(request, MAX_BODY_BYTES);
  if (!blob) {
    return answer(413);
  }
  const body = await blob.text();
  if (!(await isSentSignature(secret, { body, id, now: Date.now(), signature, timestamp }))) {
    return answer(401);
  }
  const event = readSentEvent(body);
  try {
    if (event?.kind === "message") {
      const { kind: _kind, ...report } = event;
      await ctx.runMutation(internal.customerPhoneMessages.applyReport, {
        ...report,
        webhookId: id,
      });
    } else if (event && readPhoneNumber(event.phone).kind === "international") {
      await ctx.runMutation(internal.customerPhoneContacts.applyKeyword, event);
    }
  } catch {
    console.error("sent_webhook_not_saved");
    return answer(503);
  }
  return answer(204);
});
