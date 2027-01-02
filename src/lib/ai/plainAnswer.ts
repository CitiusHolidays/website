/** What an answer may hold as HTML. A "<" before any other word is a sign, as in "under <ten kg". */
const TAGS =
  "a b blockquote br code del details div em font h1 h2 h3 h4 h5 h6 hr i iframe img ins li mark ol p pre s script small span strike strong style sub summary sup svg table tbody td tfoot th thead tr u ul".split(
    " "
  );
const NAMES = TAGS.join("|");
/** What follows a tag's name has to read like an attribute: in "a<b and c>d" and "<b 500" it does not. */
const ATTRIBUTES = `\\s+[\\w:-]+\\s*=(?:"[^"]*"|'[^']*'|[^"'<>])*`;
const TAG = new RegExp(`<(?:/(?:${NAMES})\\s*|(?:${NAMES})(?:${ATTRIBUTES}|\\s*/?))>`, "gi");
/** A known tag at the end whose attributes are still being written. */
const TAG_WITH_MORE = new RegExp(`<(?:${NAMES})${ATTRIBUTES}(?:"[^"]*|'[^']*)?$`, "i");
const NAME_AT_END = /<\/?([a-z][a-z0-9]*)?$/i;

/** A tag whose name is still being written, as "<str" of "<strong>". */
const withoutNameBegun = (text: string) =>
  text.replace(NAME_AT_END, (begun, name = "") =>
    TAGS.some((tag) => tag.startsWith(name.toLowerCase())) ? "" : begun
  );

const SIGN_BEFORE_A_WORD = /<(?=\/?[a-z])/gi;
const TAG_WITH_MORE_ONLY = new RegExp(`^(?:${TAG_WITH_MORE.source})`, "i");
const COMPLETE_TAG = new RegExp(`^(?:${TAG.source})`, "i");

/**
 * An answer whose lone "<" is written as HTML writes a sign. Read as HTML without this, "under <ten kg"
 * opens a tag that nobody closes, and the words after it are gone. Real tags stay for the cleaning.
 */
export const withSignsAsText = (answer: string) =>
  answer.replace(SIGN_BEFORE_A_WORD, (sign, at: number) => {
    const rest = answer.slice(at);
    const isTag =
      COMPLETE_TAG.test(rest) || TAG_WITH_MORE_ONLY.test(rest) || withoutNameBegun(rest) === "";
    return isTag ? sign : "&lt;";
  });

const MARKS: readonly [mark: RegExp, text: string][] = [
  [/<br\s*\/?>/gi, "\n"],
  [TAG, ""],
  [TAG_WITH_MORE, ""],
  [/^[ \t]*#{1,6}[ \t]+/gm, ""],
  [/^([ \t]*)[*+-][ \t]+/gm, "$1• "],
  [/\[([^\]\n]+)\]\([^)\n]*\)/g, "$1"],
  [/\*\*|__|`/g, ""],
  [/\*(\S(?:[^*\n]*\S)?)\*/g, "$1"],
];

/** An answer of the AI as words to read, for when the part that draws its Markdown did not come. */
export function plainAnswer(markdown: string) {
  return MARKS.reduce(
    (text, [mark, instead]) => text.replace(mark, instead),
    withoutNameBegun(markdown)
  ).trim();
}
