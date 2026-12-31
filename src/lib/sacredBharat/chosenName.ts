const CHOSEN_NAME_MAX_LENGTH = 30;
const CHOSEN_NAME_MIN_LENGTH = 2;
/** Fewer digits than any phone number, and enough for "Yatri 2027". */
const MAX_DIGITS = 5;

export type ChosenNameProblem = "contact_details" | "invalid_characters" | "too_long" | "too_short";

const LINE_AND_SPACE_RUNS = /\s+/gu;
/** Letters of any script with their marks and joiners, digits, spaces and the marks names use. */
const NAME_CHARACTERS = /^(?:[\p{L}\p{M}\p{Nd} .,'’&()_-]|\u200C|\u200D)*$/u;
const LETTER = /\p{L}/u;
const DIGITS = /\p{Nd}/gu;
/** An address or a link, also when spelled out to slip through. */
const ADDRESS_OR_LINK =
  /@|:\/\/|\bwww\b|\b(?:at|dot)\s*(?:gmail|yahoo|outlook|hotmail|com|in|org|net)\b|[\p{L}\p{Nd}]\s*\.\s*(?:com|in|org|net|co|io|me|app|info|biz|online|site|shop|store|xyz|link|live|club|ai|tv|us|uk|ly|gg)(?![\p{L}\p{Nd}])/iu;

/**
 * The name a pilgrim chose for the leaderboard, tidied, or why it cannot be used. The page and the
 * server both ask here. It is a name for others to read, so it may not carry a way to be contacted.
 */
export function checkChosenName(
  value: string
): { name: string; problem: null } | { name: null; problem: ChosenNameProblem } {
  const name = value.normalize("NFKC").replace(LINE_AND_SPACE_RUNS, " ").trim();
  const refuse = (problem: ChosenNameProblem) => ({ name: null, problem });
  const { length } = [...name];
  if (length > CHOSEN_NAME_MAX_LENGTH) {
    return refuse("too_long");
  }
  if (ADDRESS_OR_LINK.test(name) || (name.match(DIGITS)?.length ?? 0) > MAX_DIGITS) {
    return refuse("contact_details");
  }
  if (!NAME_CHARACTERS.test(name)) {
    return refuse("invalid_characters");
  }
  return length < CHOSEN_NAME_MIN_LENGTH || !LETTER.test(name)
    ? refuse("too_short")
    : { name, problem: null };
}
