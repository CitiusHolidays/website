import { isJsonObject, type JsonObject, type JsonValue } from "@/lib/jsonValue";
import { isRuntimeString } from "../runtimeValues";

export type ClientAiTerminalState =
  | "generating"
  | "complete"
  | "cancelled"
  | "interrupted"
  | "failed";

export interface ClientAiPart {
  id: string;
  text: string;
  /** `status` says what is happening until there are words; it is never kept. */
  type: "error" | "status" | "text";
}

export interface ClientAiMessage {
  id: string;
  parts: ClientAiPart[];
  role: "assistant";
  terminalState: ClientAiTerminalState;
}

export function createClientAiMessage(id: string): ClientAiMessage {
  return { id, parts: [], role: "assistant", terminalState: "generating" };
}

/** Puts the part in the place of the last one of its type, or takes that away for empty text. */
export function withPart(
  message: ClientAiMessage,
  type: ClientAiPart["type"],
  text: string
): ClientAiMessage {
  const others = message.parts.filter((part) => part.type !== type);
  return { ...message, parts: text ? [...others, { id: type, text, type }] : others };
}

export function clientAiText(message: ClientAiMessage): string {
  return message.parts.find(({ type }) => type === "text")?.text ?? "";
}

/** How the server's stream ended. `lost` is a stream that stopped without saying so. */
export type AnswerEnd = { kind: "complete" } | { kind: "failed"; text: string } | { kind: "lost" };

interface AnswerEvents {
  onStatus: (text: string) => void;
  onText: (delta: string) => void;
}

const EVENT_BOUNDARY_PATTERN = /\r?\n\r?\n/;
const DATA_PREFIX = "data:";

function parseEvent(eventText: string): JsonObject | null {
  if (!eventText.startsWith(DATA_PREFIX)) {
    return null;
  }
  try {
    const event: JsonValue = JSON.parse(eventText.slice(DATA_PREFIX.length));
    return isJsonObject(event) ? event : null;
  } catch {
    return null;
  }
}

function readEvent(event: JsonObject, events: AnswerEvents): AnswerEnd | null {
  switch (event.type) {
    case "text-delta":
      if (isRuntimeString(event.delta)) {
        events.onText(event.delta);
      }
      return null;
    case "data-status":
      if (isJsonObject(event.data) && isRuntimeString(event.data.text)) {
        events.onStatus(event.data.text);
      }
      return null;
    case "finish":
      return { kind: "complete" };
    case "abort":
      return { kind: "lost" };
    case "error":
      return { kind: "failed", text: isRuntimeString(event.errorText) ? event.errorText : "" };
    default:
      return null;
  }
}

/**
 * Reads the answer until it ends. The server keeps the stream open a moment longer to write down how
 * it went; that is not the visitor's to wait for, so it is read out behind them. Closing it instead
 * would look like someone leaving.
 */
export async function readAnswerStream(
  stream: ReadableStream<Uint8Array>,
  events: AnswerEvents
): Promise<AnswerEnd> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      // biome-ignore lint/performance/noAwaitInLoops: One stream is read in order.
      const { done, value } = await reader.read();
      if (done) {
        return { kind: "lost" };
      }
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split(EVENT_BOUNDARY_PATTERN);
      buffer = parts.pop() ?? "";
      for (const part of parts) {
        const event = parseEvent(part);
        const end = event && readEvent(event, events);
        if (end) {
          readToTheEnd(reader);
          return end;
        }
      }
    }
  } catch {
    return { kind: "lost" };
  }
}

async function readToTheEnd(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<void> {
  try {
    // biome-ignore lint/performance/noAwaitInLoops: One stream is read in order.
    while (!(await reader.read()).done) {
      // Nothing after the end is for the visitor.
    }
  } catch {
    // The answer is already complete.
  }
}
