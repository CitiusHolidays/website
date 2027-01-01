import { AnswerReveal, browserScreen, type RevealScreen } from "./answerReveal";
import {
  type AnswerEnd,
  type ClientAiMessage,
  clientAiMessage,
  createClientAiMessage,
  readAnswerStream,
} from "./uiMessageStream";

const REQUEST_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
const LOST: AnswerEnd = { kind: "lost" };
/**
 * A dead line often says nothing at all, so this much silence counts as one. Longer than the server
 * itself ever stays silent (`runtimePolicy.ts`), with room for the security check before the words.
 */
const LONGEST_QUIET_SECONDS = { beforeWords: 25, betweenWords: 15 } as const;

export interface StreamAnswerOptions {
  failureText: string;
  id: string;
  onMessage: (message: ClientAiMessage) => void;
  request: (signal: AbortSignal) => Promise<Response>;
  responseErrorText: (response: Response) => Promise<string> | string;
  screen?: RevealScreen;
  signal: AbortSignal;
}

function requestReference(response: Response): string {
  const reference = response.headers.get("x-request-id")?.trim();
  return reference && REQUEST_ID_PATTERN.test(reference) ? ` Reference: ${reference}` : "";
}

/**
 * Asks a question once and draws the answer. Every change comes through `onMessage`, at most once a
 * frame, and the last one has a terminal state. An answer that is cut off keeps its whole words and
 * ends as interrupted. Aborting `signal` ends it at once with the words shown.
 */
export async function streamAnswer({
  failureText,
  id,
  onMessage,
  request,
  responseErrorText,
  screen = browserScreen,
  signal,
}: StreamAnswerOptions): Promise<ClientAiMessage> {
  const line = new AbortController();
  const watching = new AbortController();
  let message = createClientAiMessage(id);
  let longestQuiet: number = LONGEST_QUIET_SECONDS.beforeWords;
  let quiet = 0;
  let status = "";
  let text = "";
  const show = (terminalState: ClientAiMessage["terminalState"], error = "") => {
    if (message.terminalState === "generating") {
      message = clientAiMessage(id, { error, status, text }, terminalState);
      onMessage(message);
    }
  };
  const reveal = new AnswerReveal((drawn) => {
    status = "";
    text = drawn;
    show("generating");
  }, screen);
  const end = (terminalState: ClientAiMessage["terminalState"], error?: string) => {
    reveal.stop();
    status = "";
    show(terminalState, error);
  };

  const answer = async (): Promise<AnswerEnd> => {
    const response = await request(line.signal);
    const reference = requestReference(response);
    if (!(response.ok && response.body)) {
      response.body?.cancel().catch(() => undefined);
      return { kind: "failed", text: `${await responseErrorText(response)}${reference}` };
    }
    const answerEnd = await readAnswerStream(response.body, {
      onStatus: (words) => {
        quiet = 0;
        status = words;
        show("generating");
      },
      onText: (delta) => {
        quiet = 0;
        longestQuiet = LONGEST_QUIET_SECONDS.betweenWords;
        reveal.append(delta);
      },
    });
    return answerEnd.kind === "failed"
      ? { kind: "failed", text: `${answerEnd.text || failureText}${reference}` }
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
  const stopped = new Promise<AnswerEnd>((resolve) => {
    const stop = () => {
      end("cancelled");
      resolve(LOST);
    };
    signal.addEventListener("abort", stop, { once: true });
    if (signal.aborted) {
      stop();
    }
  });
  if (signal.aborted) {
    return message;
  }

  const answerEnd = await Promise.race([answer().catch(() => LOST), goneQuiet(), stopped]);
  watching.abort();
  if (answerEnd.kind === "lost") {
    // Whatever the line still brings is not for this answer any more.
    line.abort();
  }
  await reveal.finish(answerEnd.kind === "complete");
  if (answerEnd.kind === "failed") {
    end("failed", answerEnd.text);
  } else if (text.trim()) {
    end(answerEnd.kind === "complete" ? "complete" : "interrupted");
  } else {
    end("failed", failureText);
  }
  return message;
}
