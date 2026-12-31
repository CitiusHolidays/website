import { publicOfficeLines } from "./canonicalPublicFacts";

/**
 * Questions the site can answer word for word from its own pages. They cost no model request, and
 * the free allowance is small. A question counts only when every word in it is one of these, so
 * anything with more to it still goes to the model.
 */
const GREETING_WORDS = new Set("hi hello hey namaste morning afternoon evening".split(" "));
const GREETING_FILLER_WORDS = new Set("good there".split(" "));
const THANKS_WORDS = new Set("thanks thank you so very much a lot ok okay great".split(" "));
const CONTACT_WORDS = new Set(
  "phone number numbers telephone call contact address addresses office offices reach".split(" ")
);
const CONTACT_FILLER_WORDS = new Set(
  "a an and are at can citius could details do for give have holidays how i in is located me of on please share team tell the there to us what whats where wheres you your".split(
    " "
  )
);
const CITY_BY_WORD = new Map([
  ["bangalore", "Bengaluru"],
  ["bengaluru", "Bengaluru"],
  ["calcutta", "Kolkata"],
  ["kolkata", "Kolkata"],
  ["bombay", "Mumbai"],
  ["mumbai", "Mumbai"],
]);

const APOSTROPHES_PATTERN = /['’]/g;
const WORD_PATTERN = /[\p{L}\p{M}\p{N}]+/gu;

function officeAnswer(words: readonly string[]): string {
  const cities = new Set(words.flatMap((word) => CITY_BY_WORD.get(word) ?? []));
  const lines = publicOfficeLines(cities).map((line) => {
    const [name, ...rest] = line.split(": ");
    return `- **${name}**: ${rest.join(": ")}`;
  });
  return [
    "Here is how to reach the Citius team:",
    lines.join("\n"),
    "You can also press **Ask Citius to contact me** below and leave your details.",
  ].join("\n\n");
}

export function answerFromSite(question: string): string | null {
  const words: readonly string[] =
    question.toLowerCase().replace(APOSTROPHES_PATTERN, "").match(WORD_PATTERN) ?? [];
  if (words.length === 0) {
    return null;
  }
  if (
    words.some((word) => GREETING_WORDS.has(word)) &&
    words.every((word) => GREETING_WORDS.has(word) || GREETING_FILLER_WORDS.has(word))
  ) {
    return "Hello, and welcome to Citius. Where are you thinking of going, roughly when, and how many of you are travelling?";
  }
  if (words.includes("thanks") || words.includes("thank")) {
    return words.every((word) => THANKS_WORDS.has(word))
      ? "You are welcome. If anything else about your trip comes to mind, just ask."
      : null;
  }
  const isContactQuestion =
    words.some((word) => CONTACT_WORDS.has(word)) &&
    words.every(
      (word) => CONTACT_WORDS.has(word) || CONTACT_FILLER_WORDS.has(word) || CITY_BY_WORD.has(word)
    );
  return isContactQuestion ? officeAnswer(words) : null;
}

/** Said at once when the day's free answers are used up, instead of trying models that will refuse. */
export function allowanceUsedUpAnswer(contactButton: string): string {
  return [
    "I have given all the answers I can for now, so I cannot help with this one here. The Citius team can.",
    publicOfficeLines()
      .map((line) => {
        const [name, contact] = line.split(": ");
        return `- **${name}**: ${contact?.split(",")[0]}`;
      })
      .join("\n"),
    `Or press **${contactButton}** below, and someone will get back to you.`,
  ].join("\n\n");
}
