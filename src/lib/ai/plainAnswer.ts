/** What an answer may hold as HTML. A "<" before any other word is a sign, as in "under <ten kg". */
const TAGS =
  "a b blockquote br code del details div em font h1 h2 h3 h4 h5 h6 hr i iframe img ins li mark ol p pre s script small span strike strong style sub summary sup svg table tbody td tfoot th thead tr u ul".split(
    " "
  );
const TAG = new RegExp(`</?(?:${TAGS.join("|")})(?:\\s[^<>]*)?/?>`, "gi");
/** A known tag at the end whose attributes are still being written. */
const TAG_WITH_MORE = new RegExp(
  `<(?:${TAGS.join("|")})(?:\\s+[\\w-]+=(?:"[^"]*"?|'[^']*'?|[^\\s"'<>]*))*(?:\\s+[\\w-]*)?/?$`,
  "i"
);
const NAME_AT_END = /<\/?([a-z][a-z0-9]*)?$/i;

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

/** A tag whose name is still being written, as "<str" of "<strong>". */
const withoutNameBegun = (text: string) =>
  text.replace(NAME_AT_END, (begun, name = "") =>
    TAGS.some((tag) => tag.startsWith(name.toLowerCase())) ? "" : begun
  );

/** An answer of the AI as words to read, for when the part that draws its Markdown did not come. */
export function plainAnswer(markdown: string) {
  return MARKS.reduce(
    (text, [mark, instead]) => text.replace(mark, instead),
    withoutNameBegun(markdown)
  ).trim();
}
