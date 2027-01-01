const MARKS: readonly [mark: RegExp, text: string][] = [
  [/<br\s*\/?>/gi, "\n"],
  // A tag, and one that is still being written at the end.
  [/<\/?[a-z][^<>]*(?:>|$)/gi, ""],
  [/^[ \t]*#{1,6}[ \t]+/gm, ""],
  [/^([ \t]*)[*+-][ \t]+/gm, "$1• "],
  [/\[([^\]\n]+)\]\([^)\n]*\)/g, "$1"],
  [/\*\*|__|`/g, ""],
  [/\*(\S(?:[^*\n]*\S)?)\*/g, "$1"],
];

/** An answer of the AI as words to read, for when the part that draws its Markdown did not come. */
export function plainAnswer(markdown: string) {
  return MARKS.reduce((text, [mark, instead]) => text.replace(mark, instead), markdown).trim();
}
