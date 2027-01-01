/**
 * How the words of an answer appear. The model writes in bursts with gaps of up to half a second
 * between them, so what has arrived is let out evenly: faster the more is waiting, slower as it runs
 * low, and at once when the answer is finished. These are all the timing rules in the browser; the
 * server's are in `runtimePolicy.ts`.
 */
export const ANSWER_PACE = {
  /** Words that are waiting are let out over about this long, which carries a gap between bursts. */
  catchUpMs: 320,
  /** A finished answer is all there after this, however much was still waiting. */
  closingMs: 100,
  /** How quickly the speed follows a change, so a burst is not a jump. */
  easeMs: 80,
  /** The first words are drawn with no wait, about this many characters of them. */
  openingChars: 14,
  /** Never slower than this while words are waiting. */
  slowestCharsPerSecond: 60,
} as const;

export interface AnswerPace {
  charsPerSecond: number;
  shown: number;
}

export const PACE_AT_START: AnswerPace = { charsPerSecond: 0, shown: 0 };

interface PaceStep {
  elapsedMs: number;
  finished: boolean;
  received: number;
}

/** Where the reveal stands after `elapsedMs` more. It never runs ahead of what has arrived. */
export function nextPace(
  { charsPerSecond, shown }: AnswerPace,
  { elapsedMs, finished, received }: PaceStep
): AnswerPace {
  const { catchUpMs, closingMs, easeMs, openingChars, slowestCharsPerSecond } = ANSWER_PACE;
  const isOpening = shown === 0;
  const waiting = received - shown;
  if (waiting <= 0) {
    return { charsPerSecond, shown };
  }
  const wanted = Math.max((waiting / catchUpMs) * 1000, slowestCharsPerSecond);
  const eased = isOpening
    ? slowestCharsPerSecond
    : charsPerSecond + (wanted - charsPerSecond) * (1 - Math.exp(-elapsedMs / easeMs));
  // The closing speed is kept once reached: easing off would drag out the last words.
  const speed = finished ? Math.max(charsPerSecond, (waiting / closingMs) * 1000) : eased;
  return {
    charsPerSecond: speed,
    shown: Math.min(received, (isOpening ? openingChars : shown) + (speed * elapsedMs) / 1000),
  };
}

const SPACE_PATTERN = /\s/u;
/** A line so far holding only what introduces it (a bullet, a number, a heading mark). */
const BARE_LINE_START_PATTERN = /(?:^|\n)[ \t]*(?:[-*+]|\d{1,3}[.)]|#{1,6})?[ \t]*$/;
/** A last word made only of Markdown marks, which would show as marks until its words come. */
const BARE_MARKS_PATTERN = /(?:^|\s)[*_~`]+$/;
/** The end of a finished sentence or line, in Latin and Devanagari. */
const SENTENCE_END_PATTERN = /[.!?।]["'”’)*_]*(?=\s)|\n/gu;
/** Text this long without a space is a script that does not use them. */
const LONGEST_WORD = 40;
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function lastSpaceBefore(text: string, limit: number): number {
  for (let index = limit; index > 0; index -= 1) {
    if (SPACE_PATTERN.test(text.charAt(index)) && !SPACE_PATTERN.test(text.charAt(index - 1))) {
      return index;
    }
  }
  return 0;
}

/** The end of the last letter that is certainly whole. The very last one may still grow. */
function lastWholeLetter(text: string, from: number, limit: number): number {
  let end = from;
  for (const { index, segment } of graphemes.segment(text.slice(from, limit + 1))) {
    if (from + index + segment.length > limit) {
      break;
    }
    end = from + index + segment.length;
  }
  return end;
}

/**
 * How much of `text` to draw when the reveal has reached `shown`: whole words, no half letters, and
 * no Markdown mark on its own. A finished answer is drawn to its end.
 */
export function drawableEnd(text: string, shown: number, finished: boolean): number {
  const limit = Math.floor(shown);
  if (finished && limit >= text.length) {
    return text.length;
  }
  const space = lastSpaceBefore(text, Math.min(limit, text.length));
  const end = limit - space > LONGEST_WORD ? lastWholeLetter(text, space, limit) : space;
  const drawn = text.slice(0, end);
  const bare = BARE_LINE_START_PATTERN.exec(drawn) ?? BARE_MARKS_PATTERN.exec(drawn);
  return bare ? bare.index : end;
}

/** For visitors who asked for less movement: whole sentences, as soon as they are there. */
export function sentenceEnd(text: string, finished: boolean): number {
  if (finished) {
    return text.length;
  }
  let end = 0;
  for (const { 0: mark, index } of text.matchAll(SENTENCE_END_PATTERN)) {
    end = index + mark.length;
  }
  return end;
}
