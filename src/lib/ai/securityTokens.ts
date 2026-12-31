import { type Wait, waitOnTheClock } from "./wait";

/** A visitor may be asked to tick a box, but nobody should wait on a check that never comes. */
const LONGEST_WAIT_MS = 12_000;
/** Cloudflare refuses a token after five minutes. An older one than this may not arrive in time. */
const FRESH_FOR_MS = 280_000;
/** The next token is asked for this early. The one in hand still counts until it comes. */
const RENEW_AFTER_MS = 240_000;
/** Short steps, because a computer that slept has lost none of a single long wait. */
const LOOK_EVERY_MS = 10_000;

/**
 * Holds the one-use token of the bot check between the widget that makes it and the request that
 * spends it. A new one is asked for whenever one is spent or grows old, so it is ready before the
 * next question.
 */
export class SecurityTokens {
  private readonly askForNew: () => void;
  private held = new AbortController();
  private madeAt = 0;
  private readonly now: () => number;
  private token = "";
  private readonly wait: Wait;
  private waiting: ((token: string) => void) | null = null;

  constructor(askForNew: () => void, now: () => number = Date.now, wait: Wait = waitOnTheClock) {
    this.askForNew = askForNew;
    this.now = now;
    this.wait = wait;
  }

  put(token: string): void {
    if (this.waiting) {
      this.waiting(token);
      return;
    }
    this.clear();
    this.madeAt = this.now();
    this.token = token;
    this.renewInTime(this.held.signal);
  }

  private clear(): void {
    this.token = "";
    this.held.abort();
    this.held = new AbortController();
  }

  /** The token, waiting for it if the check is still running. Empty when it does not come. */
  async take(signal: AbortSignal): Promise<string> {
    if (signal.aborted) {
      return "";
    }
    const ready = this.age() < FRESH_FOR_MS ? this.token : "";
    if (this.token) {
      // Spent now or too old: either way the widget has to make another.
      this.clear();
      this.askForNew();
    }
    if (ready) {
      return ready;
    }
    const next = await this.next(signal);
    if (next) {
      this.askForNew();
    }
    return next;
  }

  private age(): number {
    return this.now() - this.madeAt;
  }

  private async renewInTime(held: AbortSignal): Promise<void> {
    while (this.age() < RENEW_AFTER_MS) {
      // biome-ignore lint/performance/noAwaitInLoops: One look after another.
      await this.wait(LOOK_EVERY_MS, held);
    }
    this.askForNew();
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
