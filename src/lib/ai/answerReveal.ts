import { drawableEnd, nextPace, PACE_AT_START, sentenceEnd } from "./answerPace";
import { type Wait, waitOnTheClock } from "./wait";

/** The browser's frames, the clock and the page's state, so a test can stand in for them. */
export interface RevealScreen {
  cancelFrame: (id: number) => void;
  isHidden: () => boolean;
  now: () => number;
  requestFrame: (callback: () => void) => number;
  wait: Wait;
  wantsLessMotion: () => boolean;
}

export const browserScreen: RevealScreen = {
  cancelFrame: (id) => cancelAnimationFrame(id),
  isHidden: () => document.hidden,
  now: () => performance.now(),
  requestFrame: (callback) => requestAnimationFrame(callback),
  wait: waitOnTheClock,
  wantsLessMotion: () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false,
};

/** Slower frames than this mean the page was away or stuck, not that time should be caught up on. */
const LONGEST_FRAME_MS = 100;
/** A page that is hidden while the last words are drawn gets no more frames, so they are drawn then. */
const LONGEST_FINISH_MS = 1000;

/**
 * Turns the text as it arrives into the text as it is drawn, at most once a frame. A page nobody is
 * looking at gets no frames, so there the text is simply all drawn. Text is only ever added, so what
 * is drawn stays as it is.
 */
export class AnswerReveal {
  private drawn = "";
  private readonly ended = new AbortController();
  private finished = false;
  private frame: number | null = null;
  private lastFrameAt = 0;
  private readonly onDraw: (text: string) => void;
  private pace = PACE_AT_START;
  private received = "";
  private readonly screen: RevealScreen;

  constructor(onDraw: (text: string) => void, screen: RevealScreen = browserScreen) {
    this.onDraw = onDraw;
    this.screen = screen;
  }

  append(text: string): void {
    if (text && !this.ended.signal.aborted) {
      this.received += text;
      this.schedule();
    }
  }

  /** The text up to its last whole word, where an answer can go on. Half a word is never drawn. */
  keepWholeWords(): string {
    const whole = drawableEnd(this.received, this.received.length, false);
    this.received = this.received.slice(0, Math.max(whole, this.drawn.length));
    this.pace = { ...this.pace, shown: Math.min(this.pace.shown, this.received.length) };
    return this.received;
  }

  /** Resolves once the last word is drawn, or once it is stopped. */
  async finish(): Promise<void> {
    const { signal } = this.ended;
    if (this.drawn === this.received || signal.aborted) {
      return;
    }
    this.finished = true;
    const drawnToTheEnd = new Promise((resolve) => {
      signal.addEventListener("abort", resolve, { once: true });
    });
    this.schedule();
    await Promise.race([drawnToTheEnd, this.screen.wait(LONGEST_FINISH_MS, signal)]);
    this.draw(this.received.length);
  }

  /** Leaves what is drawn as it is. */
  stop(): void {
    if (this.frame !== null) {
      this.screen.cancelFrame(this.frame);
      this.frame = null;
    }
    this.ended.abort();
  }

  private schedule(): void {
    if (this.screen.isHidden()) {
      this.draw(
        this.finished
          ? this.received.length
          : drawableEnd(this.received, this.received.length, false)
      );
      return;
    }
    if (this.frame === null) {
      this.lastFrameAt = this.screen.now();
      this.frame = this.screen.requestFrame(this.step);
    }
  }

  private readonly step = (): void => {
    this.frame = null;
    const now = this.screen.now();
    const { finished, received } = this;
    if (this.screen.wantsLessMotion()) {
      this.draw(sentenceEnd(received, finished));
    } else {
      this.pace = nextPace(this.pace, {
        elapsedMs: Math.min(now - this.lastFrameAt, LONGEST_FRAME_MS),
        finished,
        received: received.length,
      });
      this.draw(drawableEnd(received, this.pace.shown, finished));
    }
    this.lastFrameAt = now;
    if (this.drawn !== received && !this.isWaitingForMore()) {
      this.frame = this.screen.requestFrame(this.step);
    }
  };

  /** Everything whole is drawn; only new text can move things on, and it asks for a frame. */
  private isWaitingForMore(): boolean {
    return (
      !this.finished && (this.pace.shown >= this.received.length || this.screen.wantsLessMotion())
    );
  }

  private draw(end: number): void {
    if (this.ended.signal.aborted) {
      return;
    }
    if (end > this.drawn.length) {
      this.drawn = this.received.slice(0, end);
      this.pace = { ...this.pace, shown: Math.max(this.pace.shown, end) };
      this.onDraw(this.drawn);
    }
    if (this.finished && this.drawn === this.received) {
      this.stop();
    }
  }
}
