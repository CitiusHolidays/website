import { drawableEnd } from "./answerPace";
import { AnswerReveal, type RevealScreen } from "./answerReveal";
import {
  type AnswerEnd,
  type ClientAiMessage,
  clientAiText,
  createClientAiMessage,
  readAnswerStream,
  withPart,
} from "./uiMessageStream";

const REQUEST_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
const RECONNECTING_STATUS = "Reconnecting";
/** How long a dropped connection may take to come back before the visitor is asked what to do. */
const RECONNECT_WAIT_MS = 20_000;
const RECONNECT_PAUSE_MS = 600;
/** Words an answer may repeat when it picks up where it was cut off. */
const LONGEST_REPEAT = 200;

export interface StreamAnswerOptions {
  /** Whether a cut-off answer can be asked to go on from the text it is given. */
  canContinue?: boolean;
  failureText: string;
  id: string;
  onMessage: (message: ClientAiMessage) => void;
  /** Sends the question. `soFar` holds the words already shown when it goes on after a loss. */
  request: (soFar: string) => Promise<Response>;
  responseErrorText: (response: Response) => Promise<string> | string;
  screen?: RevealScreen;
  signal: AbortSignal;
  waitForNetwork?: (signal: AbortSignal) => Promise<boolean>;
}

/** Waits until the browser says it is online again. False when that takes too long. */
function waitForNetwork(signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    const settle = (isBack: boolean) => {
      clearTimeout(timer);
      window.removeEventListener("online", back);
      signal.removeEventListener("abort", leave);
      resolve(isBack);
    };
    const back = () => settle(true);
    const leave = () => settle(false);
    const isOnline = navigator.onLine !== false;
    const timer = setTimeout(
      () => settle(isOnline),
      isOnline ? RECONNECT_PAUSE_MS : RECONNECT_WAIT_MS
    );
    window.addEventListener("online", back, { once: true });
    signal.addEventListener("abort", leave, { once: true });
  });
}

const WORD_CHARACTER_PATTERN = /[\p{L}\p{M}\p{N}]/u;
const NO_SPACE_BEFORE_PATTERN = /^[\s.,;:!?।)]/u;

function isWordEdge(text: string, index: number): boolean {
  return !(
    WORD_CHARACTER_PATTERN.test(text.charAt(index - 1)) &&
    WORD_CHARACTER_PATTERN.test(text.charAt(index))
  );
}

/** Joins the rest of an answer to its beginning, without the words it said again. */
export function joinContinuation(before: string, rest: string): string {
  const opening = rest.trimStart();
  for (let size = Math.min(LONGEST_REPEAT, opening.length, before.length); size > 0; size -= 1) {
    const repeats = before.endsWith(opening.slice(0, size));
    if (repeats && isWordEdge(before, before.length - size) && isWordEdge(opening, size)) {
      return before + opening.slice(size);
    }
  }
  const needsSpace = rest === opening && !NO_SPACE_BEFORE_PATTERN.test(rest);
  return `${before}${needsSpace ? " " : ""}${rest}`;
}

function requestReference(response: Response): string {
  const reference = response.headers.get("x-request-id")?.trim();
  return reference && REQUEST_ID_PATTERN.test(reference) ? ` Reference: ${reference}` : "";
}

/**
 * Asks a question and draws the answer. Every change comes through `onMessage`, at most once a frame,
 * and the last one has a terminal state. Aborting `signal` ends it at once with the words shown.
 */
export async function streamAnswer({
  canContinue = false,
  failureText,
  id,
  onMessage,
  request,
  responseErrorText,
  screen,
  signal,
  waitForNetwork: networkIsBack = waitForNetwork,
}: StreamAnswerOptions): Promise<ClientAiMessage> {
  let message = createClientAiMessage(id);
  let received = "";
  const change = (next: ClientAiMessage) => {
    if (message.terminalState === "generating") {
      message = next;
      onMessage(message);
    }
  };
  const reveal = new AnswerReveal(
    (text) => change(withPart(withPart(message, "status", ""), "text", text)),
    screen
  );
  const end = (terminalState: ClientAiMessage["terminalState"], errorText = "") => {
    reveal.stop();
    change({
      ...withPart(withPart(message, "status", ""), "error", errorText),
      terminalState,
    });
    return message;
  };
  const cancel = () => {
    end("cancelled");
  };
  signal.addEventListener("abort", cancel, { once: true });

  const askOnce = async (soFar: string): Promise<AnswerEnd> => {
    let response: Response;
    try {
      response = await request(soFar);
    } catch {
      return { kind: "lost" };
    }
    if (!(response.ok && response.body)) {
      const text = await responseErrorText(response);
      response.body?.cancel().catch(() => undefined);
      return { kind: "failed", text: `${text}${requestReference(response)}` };
    }
    let rest = "";
    const answerEnd = await readAnswerStream(response.body, {
      onStatus: (text) => {
        if (!received) {
          change(withPart(message, "status", text));
        }
      },
      onText: (delta) => {
        rest += delta;
        received = soFar ? joinContinuation(soFar, rest) : rest;
        reveal.receive(received);
      },
    });
    return answerEnd.kind === "failed"
      ? {
          kind: "failed",
          text: `${answerEnd.text || failureText}${requestReference(response)}`,
        }
      : answerEnd;
  };

  try {
    let answerEnd = await askOnce("");
    if (answerEnd.kind === "lost" && canContinue && !signal.aborted) {
      change(withPart(message, "status", RECONNECTING_STATUS));
      if (await networkIsBack(signal)) {
        answerEnd = await askOnce(received.slice(0, drawableEnd(received, received.length, false)));
      }
    }
    if (signal.aborted) {
      return message;
    }
    if (received) {
      await reveal.finish();
    }
    if (answerEnd.kind === "failed") {
      return end("failed", answerEnd.text);
    }
    if (answerEnd.kind === "complete" && received.trim()) {
      return end("complete");
    }
    return clientAiText(message) ? end("interrupted") : end("failed", failureText);
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}
