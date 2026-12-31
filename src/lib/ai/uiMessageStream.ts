import { isJsonObject, type JsonObject, type JsonValue } from "@/lib/jsonValue";
import { isRuntimeNumber, isRuntimeString } from "../runtimeValues";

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

/** The message with these texts, always in this order. A part without text is left out. */
export function clientAiMessage(
  id: string,
  texts: Record<ClientAiPart["type"], string>,
  terminalState: ClientAiTerminalState
): ClientAiMessage {
  const parts = (["text", "status", "error"] as const).flatMap((type) =>
    texts[type] ? [{ id: type, text: texts[type], type }] : []
  );
  return { id, parts, role: "assistant", terminalState };
}

export function clientAiText(message: ClientAiMessage): string {
  return message.parts.find(({ type }) => type === "text")?.text ?? "";
}

/** How the server's stream ended. `lost` is a stream that stopped without saying so. */
export type AnswerEnd = { kind: "complete" } | { kind: "failed"; text: string } | { kind: "lost" };

interface AnswerEvents {
  /** How many models were asked for this answer, said just before its first word. */
  onRequests: (count: number) => void;
  onStatus: (text: string) => void;
  onText: (delta: string) => void;
}

const EVENT_BOUNDARY_PATTERN = /\r?\n\r?\n/;
const LINE_PATTERN = /\r?\n/;
const DATA_PREFIX = "data:";

function parseEvent(eventText: string): JsonObject | null {
  const data = eventText
    .split(LINE_PATTERN)
    .flatMap((line) => (line.startsWith(DATA_PREFIX) ? [line.slice(DATA_PREFIX.length)] : []))
    .join("\n");
  try {
    const event: JsonValue = JSON.parse(data);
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
    case "data-requests":
      if (isJsonObject(event.data) && isRuntimeNumber(event.data.count)) {
        events.onRequests(event.data.count);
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
      buffer += decoder.decode(value, { stream: !done });
      const parts = buffer.split(EVENT_BOUNDARY_PATTERN);
      // The last event may come without the blank line after it.
      buffer = done ? "" : (parts.pop() ?? "");
      for (const part of parts) {
        const event = parseEvent(part);
        const end = event && readEvent(event, events);
        if (end) {
          readToTheEnd(reader);
          return end;
        }
      }
      if (done) {
        return { kind: "lost" };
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
