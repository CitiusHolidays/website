/** How long the server may take, by its own clock. */
const WITHIN_MS = 5000;

/** What starting again needs from the line to the account. */
export interface StartAgainLine {
  clear: (until: number) => Promise<void>;
  isOpen: boolean;
  /** The server's own time. */
  readTime: () => Promise<number>;
}

/**
 * Empties the account, or fails when it did not. A cleared passport cannot be brought back, so this
 * never waits for a better connection. The server refuses it after five seconds of its own time, and
 * until the server answers, nobody claims to know: what the page says is always what happened.
 */
export async function startAgain(
  { clear, isOpen, readTime }: StartAgainLine,
  withinMs = WITHIN_MS
): Promise<void> {
  if (!isOpen) {
    throw new Error("NO_CONNECTION");
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const silence = new Promise<never>((_, giveUp) => {
    timer = setTimeout(() => giveUp(new Error("NO_ANSWER")), withinMs);
  });
  let time: number;
  try {
    time = await Promise.race([readTime(), silence]);
  } finally {
    clearTimeout(timer);
  }
  await clear(time + WITHIN_MS);
}
