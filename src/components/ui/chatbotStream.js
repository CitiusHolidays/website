import { streamAnswer } from "@/lib/ai/answerClient";
import { isRuntimeString, propertiesWhen } from "@/lib/runtimeValues";
import { formatConciergeResponseError } from "@/lib/userFacingErrors";

const CONCIERGE_REQUEST_FAILURE =
  "Citius Concierge could not complete that response. Please try again.";

/** What /api/chat takes: 20 messages of 4,000 characters, in 64 KB with room for the other fields. */
const MAX_SENT_MESSAGES = 20;
const MAX_SENT_PART_CHARS = 4000;
const MAX_SENT_BYTES = 56 * 1024;

/**
 * The latest part of the conversation, cut to what the server takes. It opens with a question, and
 * the newest question always goes.
 */
export function messagesToSend(messages) {
  const sent = messages.slice(-MAX_SENT_MESSAGES).map((message) => ({
    id: message.id,
    parts: (message.parts ?? []).flatMap((part) =>
      part?.type === "text" && isRuntimeString(part.text)
        ? [{ text: part.text.slice(0, MAX_SENT_PART_CHARS), type: "text" }]
        : []
    ),
    role: message.role,
  }));
  const size = () => new TextEncoder().encode(JSON.stringify(sent)).length;
  while (sent.length > 1 && (sent[0].role !== "user" || size() > MAX_SENT_BYTES)) {
    sent.shift();
  }
  return sent;
}

/**
 * @param {object} options
 * @param {string} options.id The id the answer keeps.
 * @param {Array} options.messages The conversation, ending with the question.
 * @param {(message: import("@/lib/ai/uiMessageStream").ClientAiMessage) => void} options.onMessage
 * @param {AbortSignal} options.signal
 * @param {() => Promise<string>} options.takeSecurityToken The request uses it up. It rejects
 *   when the request cannot go out without one.
 */
export async function streamChatResponse({ id, messages, onMessage, signal, takeSecurityToken }) {
  return await streamAnswer({
    failureText: CONCIERGE_REQUEST_FAILURE,
    id,
    onMessage,
    request: async (requestSignal) => {
      const turnstileToken = await takeSecurityToken();
      requestSignal.throwIfAborted();
      return await fetch("/api/chat", {
        body: JSON.stringify({
          messages: messagesToSend(messages),
          ...propertiesWhen(turnstileToken, () => ({ turnstileToken })),
        }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
        signal: requestSignal,
      });
    },
    responseErrorText: ({ status }) => formatConciergeResponseError(status),
    signal,
  });
}
