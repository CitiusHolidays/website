import { type Wait, waitOnTheClock } from "./wait";

/** A visitor may be asked to tick a box, but nobody should wait on a check that never comes. */
const LONGEST_WAIT_MS = 12_000;
/** Cloudflare refuses a token after five minutes. With the window closed, nothing else says so. */
const FRESH_FOR_MS = 280_000;

/**
 * Holds the one-use token of the bot check between the widget that makes it and the request that
 * spends it. Taking one asks for the next straight away, so it is ready before the next question.
 */
export class SecurityTokens {
  private madeAt = 0;
  private readonly now: () => number;
  private readonly onTaken: () => void;
  private token = "";
  private readonly wait: Wait;
  private waiting: ((token: string) => void) | null = null;

  constructor(onTaken: () => void, now: () => number = Date.now, wait: Wait = waitOnTheClock) {
    this.now = now;
    this.onTaken = onTaken;
    this.wait = wait;
  }

  put(token: string): void {
    if (this.waiting) {
      this.waiting(token);
      return;
    }
    this.madeAt = this.now();
    this.token = token;
  }

  clear(): void {
    this.token = "";
  }

  /** The token, waiting for it if the check is still running. Empty when it does not come. */
  async take(signal: AbortSignal): Promise<string> {
    if (signal.aborted) {
      return "";
    }
    const ready = this.now() - this.madeAt < FRESH_FOR_MS ? this.token : "";
    this.token = "";
    const token = ready || (await this.next(signal));
    if (token) {
      this.onTaken();
    }
    return token;
  }

  private next(signal: AbortSignal): Promise<string> {
    return new Promise((resolve) => {
      const over = new AbortController();
      const settle = (token: string) => {
        over.abort();
        signal.removeEventListener("abort", leave);
        this.waiting = null;
        resolve(token);
      };
      const leave = () => settle("");
      this.wait(LONGEST_WAIT_MS, over.signal).then(leave);
      signal.addEventListener("abort", leave, { once: true });
      this.waiting = settle;
    });
  }
}
