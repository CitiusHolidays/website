import { streamAnswer } from "@/lib/ai/answerClient";
import { formatJourneyPlannerResponseError } from "@/lib/userFacingErrors";

/**
 * @param {object} options
 * @param {string} options.focusTempleId
 * @param {(message: import("@/lib/ai/uiMessageStream").ClientAiMessage) => void} options.onMessage
 * @param {AbortSignal} options.signal
 * @param {string} [options.trailSlug]
 * @param {string} [options.turnstileToken] The security check, used up by one request. Empty
 *   when it did not come: then nothing is sent, and the answer has failed.
 * @param {string[]} options.visitedTempleIds
 * @param {string[]} [options.wishlistTrailSlugs]
 */
export async function streamJourneyPlannerResponse({ onMessage, signal, ...question }) {
  return await streamAnswer({
    failureText: formatJourneyPlannerResponseError(),
    id: `journey-planner-${crypto.randomUUID()}`,
    onMessage,
    request: async (requestSignal) => {
      if (question.turnstileToken === "") {
        throw new Error("The security check is missing");
      }
      return await fetch("/api/sacred-bharat/journey-planner", {
        body: JSON.stringify(question),
        headers: { "Content-Type": "application/json" },
        method: "POST",
        signal: requestSignal,
      });
    },
    responseErrorText: ({ status }) => formatJourneyPlannerResponseError(status),
    signal,
  });
}
