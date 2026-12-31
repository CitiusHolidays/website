import { drawableEnd, nextPace, PACE_AT_START, sentenceEnd } from "./answerPace";

/** The browser's frames, the clock and the page's state, so a test can stand in for them. */
export interface RevealScreen {
  cancelFrame: (id: number) => void;
  isHidden: () => boolean;
  now: () => number;
  requestFrame: (callback: () => void) => number;
  wantsLessMotion: () => boolean;
}

const browserScreen: RevealScreen = {
  cancelFrame: (id) => cancelAnimationFrame(id),
  isHidden: () => document.hidden,
  now: () => performance.now(),
  requestFrame: (callback) => requestAnimationFrame(callback),
  wantsLessMotion: () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false,
};

/** Slower frames than this mean the page was away or stuck, not that time should be caught up on. */
const LONGEST_FRAME_MS = 100;

/**
 * Turns the text as it arrives into the text as it is drawn, at most once a frame. A page nobody is
 * looking at gets no frames, so there the text is simply all drawn.
 */
export class AnswerReveal {
  private drawn = "";
  private finished = false;
  private frame: number | null = null;
  private lastFrameAt = 0;
  private readonly onDraw: (text: string) => void;
  private pace = PACE_AT_START;
  private received = "";
  private resolveEnd: () => void = () => undefined;
  private readonly screen: RevealScreen;

  constructor(onDraw: (text: string) => void, screen: RevealScreen = browserScreen) {
    this.onDraw = onDraw;
    this.screen = screen;
  }

  receive(text: string): void {
    this.received = text;
    this.schedule();
  }

  /** Resolves once the last word is drawn. */
  finish(): Promise<void> {
    this.finished = true;
    if (this.drawn === this.received) {
      return Promise.resolve();
    }
    const ended = new Promise<void>((resolve) => {
      this.resolveEnd = resolve;
    });
    this.schedule();
    return ended;
  }

  /** Leaves what is drawn as it is. */
  stop(): void {
    if (this.frame !== null) {
      this.screen.cancelFrame(this.frame);
      this.frame = null;
    }
    this.resolveEnd();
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
    if (end > this.drawn.length) {
      this.drawn = this.received.slice(0, end);
      this.pace = { ...this.pace, shown: Math.max(this.pace.shown, end) };
      this.onDraw(this.drawn);
    }
    if (this.finished && this.drawn === this.received) {
      this.resolveEnd();
    }
  }
}
