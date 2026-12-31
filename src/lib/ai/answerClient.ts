import { RestOfAnswer } from "./answerJoin";
import { AnswerReveal, browserScreen, type RevealScreen } from "./answerReveal";
import { RequestAllowance } from "./requestAllowance";
import {
  type AnswerEnd,
  type ClientAiMessage,
  clientAiMessage,
  createClientAiMessage,
  readAnswerStream,
} from "./uiMessageStream";

const REQUEST_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
const RECONNECTING_STATUS = "Reconnecting";
const LOST: AnswerEnd = { kind: "lost" };

/** How long a dropped line may take to come back before the visitor is asked what to do. */
const LONGEST_OUTAGE_MS = 30_000;
const KNOCK_EVERY_MS = 600;
/**
 * A dead line often says nothing at all. These are longer than the server itself ever stays silent
 * (`runtimePolicy.ts`), with room for the security check before the first word.
 */
const LONGEST_QUIET_SECONDS = { beforeWords: 25, goingOn: 6, words: 15 } as const;

export interface AnswerRequest {
  /** How many models this request may still ask. */
  requestsLeft: number;
  signal: AbortSignal;
  /** The words already shown, when the answer goes on after a loss. */
  soFar: string;
}

export interface StreamAnswerOptions {
  /** Whether a cut-off answer can be asked to go on from the text it is given. */
  canContinue?: boolean;
  failureText: string;
  id: string;
  /** Whether the site can be reached. It must not cost a model request. */
  knock?: (signal: AbortSignal) => Promise<boolean>;
  onMessage: (message: ClientAiMessage) => void;
  request: (request: AnswerRequest) => Promise<Response>;
  responseErrorText: (response: Response) => Promise<string> | string;
  screen?: RevealScreen;
  signal: AbortSignal;
}

/** Ends with its parent, or on its own before that. */
function childOf(parent: AbortSignal): AbortController {
  const child = new AbortController();
  if (parent.aborted) {
    child.abort();
  }
  parent.addEventListener("abort", () => child.abort(), { signal: child.signal });
  return child;
}

async function knockOnTheSite(signal: AbortSignal): Promise<boolean> {
  try {
    await fetch("/favicon.ico", { cache: "no-store", method: "HEAD", signal });
    return true;
  } catch {
    return false;
  }
}

function requestReference(response: Response): string {
  const reference = response.headers.get("x-request-id")?.trim();
  return reference && REQUEST_ID_PATTERN.test(reference) ? ` Reference: ${reference}` : "";
}

/**
 * Asks a question and draws the answer. Every change comes through `onMessage`, at most once a frame,
 * and the last one has a terminal state. Aborting `signal` ends it at once with the words shown.
 *
 * An answer that is cut off goes on by itself: it waits until the site can be reached, then asks for
 * the rest, for as long as the question has model requests left.
 */
export async function streamAnswer({
  canContinue = false,
  failureText,
  id,
  knock = knockOnTheSite,
  onMessage,
  request,
  responseErrorText,
  screen = browserScreen,
  signal,
}: StreamAnswerOptions): Promise<ClientAiMessage> {
  const allowance = new RequestAllowance();
  let message = createClientAiMessage(id);
  let status = "";
  let text = "";
  const show = (terminalState: ClientAiMessage["terminalState"], error = "") => {
    if (message.terminalState === "generating") {
      message = clientAiMessage(id, { error, status, text }, terminalState);
      onMessage(message);
    }
  };
  const reveal = new AnswerReveal((drawn) => {
    text = drawn;
    show("generating");
  }, screen);
  const end = (terminalState: ClientAiMessage["terminalState"], error?: string) => {
    reveal.stop();
    status = "";
    show(terminalState, error);
  };

  const ask = async (): Promise<AnswerEnd> => {
    const asking = childOf(signal);
    const watching = childOf(signal);
    const soFar = reveal.keepWholeWords();
    const rest = new RestOfAnswer(soFar);
    let longestQuiet: number = LONGEST_QUIET_SECONDS.beforeWords;
    let quiet = 0;
    const add = (words: string) => {
      if (words) {
        status = "";
        reveal.append(words);
      }
    };

    const answer = async (): Promise<AnswerEnd> => {
      const response = await request({
        requestsLeft: allowance.giveAll(),
        signal: asking.signal,
        soFar,
      });
      if (!(response.ok && response.body)) {
        response.body?.cancel().catch(() => undefined);
        const reason = await responseErrorText(response);
        return { kind: "failed", text: `${reason}${requestReference(response)}` };
      }
      const answerEnd = await readAnswerStream(response.body, {
        onRequests: (count) => allowance.used(count),
        onStatus: (words) => {
          quiet = 0;
          if (!soFar) {
            status = words;
            show("generating");
          }
        },
        onText: (delta) => {
          quiet = 0;
          longestQuiet = LONGEST_QUIET_SECONDS[canContinue ? "goingOn" : "words"];
          if (!asking.signal.aborted) {
            add(rest.take(delta));
          }
        },
      });
      if (answerEnd.kind === "complete") {
        add(rest.release());
      }
      return answerEnd.kind === "failed"
        ? { kind: "failed", text: `${answerEnd.text || failureText}${requestReference(response)}` }
        : answerEnd;
    };
    // Counted in steps, so a phone that slept does not wake up to a line it calls dead.
    const goneQuiet = async (): Promise<AnswerEnd> => {
      while (quiet < longestQuiet) {
        // biome-ignore lint/performance/noAwaitInLoops: One second after another.
        await screen.wait(1000, watching.signal);
        quiet += 1;
      }
      return LOST;
    };

    const answerEnd = await Promise.race([answer().catch(() => LOST), goneQuiet()]);
    watching.abort();
    if (answerEnd.kind === "lost") {
      // Whatever the dead line still brings is not for this answer any more.
      asking.abort();
    }
    return answerEnd;
  };

  /** Knocks again and again without waiting for an answer: after an outage old lines stay dead. */
  const siteIsBack = async (): Promise<boolean> => {
    const giveUpAt = screen.now() + LONGEST_OUTAGE_MS;
    const knocking = childOf(signal);
    let isBack = false;
    const heard = new Promise<void>((resolve) => {
      knocking.signal.addEventListener("abort", () => resolve(), { once: true });
    });
    while (screen.now() < giveUpAt && !knocking.signal.aborted) {
      knock(knocking.signal).then((answered) => {
        if (answered && !knocking.signal.aborted) {
          isBack = true;
          knocking.abort();
        }
      });
      // biome-ignore lint/performance/noAwaitInLoops: One knock after another.
      await Promise.race([heard, screen.wait(KNOCK_EVERY_MS, knocking.signal)]);
    }
    knocking.abort();
    return isBack;
  };

  const answerWhole = async () => {
    let answerEnd = await ask();
    while (canContinue && answerEnd.kind === "lost" && allowance.left > 0 && !signal.aborted) {
      status = RECONNECTING_STATUS;
      show("generating");
      // biome-ignore lint/performance/noAwaitInLoops: The rest is asked for once the line is back.
      if (!(await siteIsBack())) {
        break;
      }
      answerEnd = await ask();
    }
    if (answerEnd.kind === "lost") {
      reveal.keepWholeWords();
    }
    await reveal.finish();
    if (answerEnd.kind === "failed") {
      end("failed", answerEnd.text);
    } else if (text.trim()) {
      end(answerEnd.kind === "complete" ? "complete" : "interrupted");
    } else {
      end("failed", failureText);
    }
  };

  let stop: () => void = () => undefined;
  const stopped = new Promise<void>((resolve) => {
    stop = () => {
      end("cancelled");
      resolve();
    };
  });
  if (signal.aborted) {
    stop();
    return message;
  }
  signal.addEventListener("abort", stop, { once: true });
  try {
    await Promise.race([answerWhole(), stopped]);
  } finally {
    signal.removeEventListener("abort", stop);
  }
  return message;
}
