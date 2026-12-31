import { type Wait, waitOnTheClock } from "./wait";

/** A visitor may be asked to tick a box, but nobody should wait on a check that never comes. */
const LONGEST_WAIT_MS = 12_000;
/** Cloudflare refuses a token after five minutes. An older one than this may not arrive in time. */
const FRESH_FOR_MS = 280_000;
/** The next token is asked for this early. The one in hand still counts until it comes. */
const RENEW_AFTER_MS = 240_000;
/** Short steps, because a computer that slept has lost none of a single long wait. */
const LOOK_EVERY_MS = 10_000;
/** A check takes a second or two. One that is silent for this long may never answer. */
const CHECK_TAKES_MS = 5000;
/** While a question waits, a failed check is started again this often. */
const TRY_AGAIN_EVERY_MS = 2000;
const NOT_CHECKING = 0;

/**
 * Holds the one-use token of the bot check between the widget that makes it and the request that
 * spends it. A new one is asked for whenever one is spent or grows old, so it is ready before the
 * next question. Cloudflare does not say when a check died with the connection, so a question starts
 * a new check unless one is known to be at work.
 */
export class SecurityTokens {
  private readonly askForNew: () => void;
  /** Until then the check counts as being at work. Without end while a person has a box to tick. */
  private checkingUntil = NOT_CHECKING;
  private held = new AbortController();
  private madeAt = Number.NEGATIVE_INFINITY;
  private readonly now: () => number;
  private token = "";
  private readonly wait: Wait;
  private waiting: ((token: string) => void) | null = null;

  constructor(askForNew: () => void, now: () => number = Date.now, wait: Wait = waitOnTheClock) {
    this.askForNew = askForNew;
    this.now = now;
    this.wait = wait;
  }

  /** The widget has begun a check, or goes on with one after a person did their part. */
  started(): void {
    this.checkingUntil = this.now() + CHECK_TAKES_MS;
  }

  /** The widget shows a box to tick. Starting again would take it away under the person's hand. */
  needsPerson(): void {
    this.checkingUntil = Number.POSITIVE_INFINITY;
  }

  /** Whether a box to tick is on the page now. */
  get isBoxShown(): boolean {
    return this.checkingUntil === Number.POSITIVE_INFINITY;
  }

  /** The check ended without a token, or its widget is gone. */
  failed(): void {
    this.checkingUntil = NOT_CHECKING;
  }

  /** The connection is back. A check that began without it is lost, though nothing says so. */
  online(): void {
    if (this.age() >= RENEW_AFTER_MS && this.checkingUntil < Number.POSITIVE_INFINITY) {
      this.askForNew();
    }
  }

  put(token: string): void {
    this.checkingUntil = NOT_CHECKING;
    if (this.waiting) {
      this.waiting(token);
      return;
    }
    this.clear();
    this.madeAt = this.now();
    this.token = token;
    this.renewInTime(this.held.signal);
  }

  /** Forgets the token and ends its timer. */
  clear(): void {
    this.token = "";
    this.madeAt = Number.NEGATIVE_INFINITY;
    this.held.abort();
    this.held = new AbortController();
  }

  /** The token, waiting for it if the check is still running. Empty when it does not come. */
  async take(signal: AbortSignal): Promise<string> {
    if (signal.aborted) {
      return "";
    }
    const ready = this.age() < FRESH_FOR_MS ? this.token : "";
    // Spent now or too old: either way the widget has to make another.
    this.clear();
    if (this.now() >= this.checkingUntil) {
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
      if (held.aborted) {
        return;
      }
    }
    this.askForNew();
  }

  private async waitForCheck(over: AbortSignal): Promise<void> {
    for (let waited = 0; waited < LONGEST_WAIT_MS; waited += TRY_AGAIN_EVERY_MS) {
      // biome-ignore lint/performance/noAwaitInLoops: One look after another.
      await this.wait(TRY_AGAIN_EVERY_MS, over);
      if (over.aborted) {
        return;
      }
      if (this.checkingUntil === NOT_CHECKING) {
        this.askForNew();
      }
    }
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
      this.waitForCheck(over.signal).then(leave);
      signal.addEventListener("abort", leave, { once: true });
      this.waiting = settle;
    });
  }
}
