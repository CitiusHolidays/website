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
/** An address or a link with a common ending, also with spaces put in. */
const COMMON_ADDRESS =
  /@|:\/\/|\bwww\b|\b(?:at|dot)\s*(?:gmail|yahoo|outlook|hotmail|com|in|org|net)\b|[\p{L}\p{Nd}]\s*\.\s*(?:com|in|org|net|co|io|me|app|info|biz|online|site|shop|store|xyz|link|live|club|ai|tv|us|uk|ly|gg)(?![\p{L}\p{Nd}])/iu;
/** "(at)", "[dot]", "(.)", and "dot" standing between two words. */
const SPELLED_OUT =
  /[([{<]\s*(?:at|dot|\.)\s*[)\]}>]|[\p{L}\p{Nd}][\s_-]+dot[\s_-]+[\p{L}\p{Nd}]/iu;
/** A word, a dot and another word, which is a link whatever its ending. Names abbreviate instead. */
const DOTTED_WORDS = /([\p{L}\p{M}\p{Nd}_-]+)(\s*)\.(\s*)([\p{L}\p{M}]{2,})/gu;
const NAME_ABBREVIATION =
  /^(?:\p{L}\p{M}*|adv|capt|ch|col|dr|er|fr|gen|jr|km|kr|ku|late|lt|maj|md|mohd|mr|mrs|ms|mx|pt|prof|rev|sgt|shree|shri|smt|sr|sri|st|डॉ|पं|प्रो|श्री|श्रीमती)$/iu;
/** Endings people also write after a space, beyond the common ones. */
const LINK_ENDING = /^(?:blog|dev|page|photography|tours|travel|website|world)$/iu;

/** Joiners inside a word. They do not show, so a link must not hide behind one. */
const JOINERS = /[\u200C\u200D]/gu;
/**
 * Every ending in a script of India that the internet's list of endings held on 2026-12-30
 * (data.iana.org/TLD). Joined to a word it is a link. No other word in these scripts can be one.
 */
const INDIAN_LINK =
  /[\p{L}\p{M}\p{Nd}_-]\s*\.(?:कॉम|नेट|भारत|भारतम्|भारोत|संगठन|বাংলা|ভারত|ভাৰত|ਭਾਰਤ|ભારત|ଭାରତ|இந்தியா|இலங்கை|சிங்கப்பூர்|భారత్|ಭಾರತ|ഭാരതം)(?![\p{L}\p{M}])/u;
/** The dot of an initial before another word in these scripts, as in "एस.पी. सिंह". */
const INDIAN_INITIAL_DOT =
  /(?<=[\p{L}\p{M}])\.(?=\s*[\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}])/gu;
/**
 * Honorifics that are also short web names. "Sh.Ramesh" is a name and "sh.ramesh" could be a link,
 * so a joined word must begin with a capital, and may not be a usual web ending even then.
 */
const HONORIFIC_DOT =
  /(?<![\p{L}\p{M}\p{Nd}._-])([Ss]h|[Ss]k|[Bb]r|[Tt]hiru|[Tt]mt|[Kk]um)\.(?!(?:Agency|App|Blog|Cloud|Dev|Digital|Group|Guide|Holiday|Hotel|Life|Media|News|Page|Photo|Photography|Pro|Social|Space|Studio|Team|Tech|Today|Top|Tours|Travel|Video|Vip|Website|Wiki|World)(?!\p{L}))(?=\p{Lu}\p{Ll})/gu;

function hasDottedLink(name: string) {
  return Array.from(name.matchAll(DOTTED_WORDS)).some(([, label, before, after, ending]) => {
    if (NAME_ABBREVIATION.test(label)) {
      return false;
    }
    return before !== "" || after === "" || LINK_ENDING.test(ending);
  });
}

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
  const plain = name.replace(JOINERS, "");
  const withoutInitials = plain.replace(INDIAN_INITIAL_DOT, " ").replace(HONORIFIC_DOT, "$1 ");
  if (
    COMMON_ADDRESS.test(plain) ||
    SPELLED_OUT.test(plain) ||
    INDIAN_LINK.test(plain) ||
    hasDottedLink(withoutInitials) ||
    (name.match(DIGITS)?.length ?? 0) > MAX_DIGITS
  ) {
    return refuse("contact_details");
  }
  if (!NAME_CHARACTERS.test(name)) {
    return refuse("invalid_characters");
  }
  return length < CHOSEN_NAME_MIN_LENGTH || !LETTER.test(name)
    ? refuse("too_short")
    : { name, problem: null };
}
