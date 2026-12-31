import { streamAnswer } from "@/lib/ai/answerClient";
import { propertiesWhen } from "@/lib/runtimeValues";
import { formatConciergeResponseError } from "@/lib/userFacingErrors";

export const CONCIERGE_REQUEST_FAILURE =
  "Citius Concierge could not complete that response. Please try again.";

/** The half answer goes with the question again, so the model can carry on from it. */
function withHalfAnswer(messages, id, soFar) {
  return soFar
    ? [...messages, { id, parts: [{ text: soFar, type: "text" }], role: "assistant" }]
    : messages;
}

/**
 * @param {object} options
 * @param {string} options.id The id the answer keeps.
 * @param {Array} options.messages The conversation, ending with the question.
 * @param {(message: import("@/lib/ai/uiMessageStream").ClientAiMessage) => void} options.onMessage
 * @param {AbortSignal} options.signal
 * @param {() => Promise<string>} options.takeSecurityToken Each request uses one up.
 */
export async function streamChatResponse({ id, messages, onMessage, signal, takeSecurityToken }) {
  return await streamAnswer({
    canContinue: true,
    failureText: CONCIERGE_REQUEST_FAILURE,
    id,
    onMessage,
    request: async (soFar) => {
      const turnstileToken = await takeSecurityToken();
      return await fetch("/api/chat", {
        body: JSON.stringify({
          messages: withHalfAnswer(messages, id, soFar),
          ...propertiesWhen(turnstileToken, () => ({ turnstileToken })),
        }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
        signal,
      });
    },
    responseErrorText: ({ status }) => formatConciergeResponseError(status),
    signal,
  });
}
