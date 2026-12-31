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
/** Browsers often do not notice a dead line, so the rest is asked for again after each of these. */
const RECONNECT_PAUSES_MS = [600, 1500, 4000] as const;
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
  waitForNetwork?: (signal: AbortSignal, pauseMs: number) => Promise<boolean>;
}

/** Waits until the browser says it is online again. False when that takes too long. */
function waitForNetwork(signal: AbortSignal, pauseMs: number): Promise<boolean> {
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
    const timer = setTimeout(() => settle(isOnline), isOnline ? pauseMs : RECONNECT_WAIT_MS);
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
  let repliesStarted = 0;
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
    repliesStarted += 1;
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

  /** Tries a few times to get through, but asks a model for the rest only once. */
  const goOn = async (): Promise<AnswerEnd> => {
    const repliesBefore = repliesStarted;
    const soFar = received.slice(0, drawableEnd(received, received.length, false));
    change(withPart(message, "status", RECONNECTING_STATUS));
    for (const pauseMs of RECONNECT_PAUSES_MS) {
      // biome-ignore lint/performance/noAwaitInLoops: Each try waits for the one before it.
      if (!(await networkIsBack(signal, pauseMs))) {
        break;
      }
      const answerEnd = await askOnce(soFar);
      if (answerEnd.kind !== "lost" || repliesStarted > repliesBefore) {
        return answerEnd;
      }
    }
    return { kind: "lost" };
  };

  try {
    let answerEnd = await askOnce("");
    if (answerEnd.kind === "lost" && canContinue && !signal.aborted) {
      answerEnd = await goOn();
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
