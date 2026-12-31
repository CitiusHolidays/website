const WORD_CHARACTER_PATTERN = /[\p{L}\p{M}\p{N}]/u;
const ENDS_IN_A_WORD_PATTERN = /\S$/u;
const STARTS_A_WORD_PATTERN = /^[^\s.,;:!?।)]/u;

/** This much said again is no accident, even when it starts in the middle of a word. */
const CERTAIN_REPEAT = 20;

function isWordEdge(text: string, index: number): boolean {
  return !(
    WORD_CHARACTER_PATTERN.test(text.charAt(index - 1)) &&
    WORD_CHARACTER_PATTERN.test(text.charAt(index))
  );
}

/** What `rest` adds to `before`, without the words at its start that `before` already ends with. */
function newWords(before: string, rest: string): string {
  const opening = rest.trimStart();
  for (let size = Math.min(opening.length, before.length); size > 0; size -= 1) {
    const repeats = before.endsWith(opening.slice(0, size));
    const startsWell = size >= CERTAIN_REPEAT || isWordEdge(before, before.length - size);
    if (repeats && startsWell && isWordEdge(opening, size)) {
      return opening.slice(size);
    }
  }
  const needsSpace = ENDS_IN_A_WORD_PATTERN.test(before) && STARTS_A_WORD_PATTERN.test(rest);
  return `${needsSpace ? " " : ""}${rest}`;
}

/**
 * The rest of an answer that was cut off after `before`. A model often says the last words again, or
 * starts over, so its first words are held back for as long as `before` already holds them.
 */
export class RestOfAnswer {
  private readonly before: string;
  private held = "";
  private isNew: boolean;

  constructor(before: string) {
    this.before = before;
    this.isNew = before === "";
  }

  /** The words of `delta`, and of what was held, that are certainly new. */
  take(delta: string): string {
    if (this.isNew) {
      return delta;
    }
    this.held += delta;
    return this.before.includes(this.held.trimStart()) ? "" : this.release();
  }

  /** What is still held once the answer is complete. */
  release(): string {
    if (this.isNew) {
      return "";
    }
    this.isNew = true;
    return newWords(this.before, this.held);
  }
}
