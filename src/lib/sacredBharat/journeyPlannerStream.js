import { streamAnswer } from "@/lib/ai/answerClient";
import { formatJourneyPlannerResponseError } from "@/lib/userFacingErrors";

/**
 * @param {object} options
 * @param {string} options.focusTempleId
 * @param {(message: import("@/lib/ai/uiMessageStream").ClientAiMessage) => void} options.onMessage
 * @param {AbortSignal} options.signal
 * @param {string} [options.trailSlug]
 * @param {string} [options.turnstileToken] The security check, used up by one request.
 * @param {string[]} options.visitedTempleIds
 * @param {string[]} [options.wishlistTrailSlugs]
 */
export async function streamJourneyPlannerResponse({ onMessage, signal, ...question }) {
  return await streamAnswer({
    failureText: formatJourneyPlannerResponseError(),
    id: `journey-planner-${crypto.randomUUID()}`,
    onMessage,
    request: ({ signal: requestSignal }) =>
      fetch("/api/sacred-bharat/journey-planner", {
        body: JSON.stringify(question),
        headers: { "Content-Type": "application/json" },
        method: "POST",
        signal: requestSignal,
      }),
    responseErrorText: ({ status }) => formatJourneyPlannerResponseError(status),
    signal,
  });
}
