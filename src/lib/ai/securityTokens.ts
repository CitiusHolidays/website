/** A visitor may be asked to tick a box, but nobody should wait on a check that never comes. */
const LONGEST_WAIT_MS = 12_000;

/**
 * Holds the one-use token of the bot check between the widget that makes it and the request that
 * spends it. Taking one asks for the next straight away, so it is ready before the next question.
 */
export class SecurityTokens {
  private readonly onTaken: () => void;
  private token = "";
  private waiting: ((token: string) => void) | null = null;

  constructor(onTaken: () => void) {
    this.onTaken = onTaken;
  }

  put(token: string): void {
    if (this.waiting) {
      this.waiting(token);
      return;
    }
    this.token = token;
  }

  clear(): void {
    this.token = "";
  }

  /** The token, waiting for it if the check is still running. Empty when it does not come. */
  take(signal: AbortSignal, longestWaitMs = LONGEST_WAIT_MS): Promise<string> {
    if (this.token) {
      const { token } = this;
      this.token = "";
      this.onTaken();
      return Promise.resolve(token);
    }
    return new Promise((resolve) => {
      const settle = (token: string) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", leave);
        this.waiting = null;
        if (token) {
          this.onTaken();
        }
        resolve(token);
      };
      const leave = () => settle("");
      const timer = setTimeout(leave, longestWaitMs);
      signal.addEventListener("abort", leave, { once: true });
      this.waiting = settle;
    });
  }
}
