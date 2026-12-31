import { writtenPlaces } from "./places";

/**
 * What a visitor plainly said about their trip, read from their own messages for the contact form. It
 * runs in the browser on the talk already on screen and asks nobody. The Concierge's answers are never
 * read: they name places the visitor did not ask for. Where the words leave a doubt, a field is empty.
 */
export interface TripFromTalk {
  destination: string;
  paxCount: string;
  travelStartDate: string;
}
export interface TalkMessage {
  parts: readonly { text?: string; type?: string }[];
  role: string;
}

const NOTHING: TripFromTalk = { destination: "", paxCount: "", travelStartDate: "" };
const MOST_PLACES = 3;

/* Words */

interface Word {
  end: number;
  folded: string;
  isCapital: boolean;
  start: number;
}
const WORD = /[\p{L}\p{M}\p{N}]+/gu;
const LATIN_ACCENT = /(\p{Script=Latin})\p{M}+/gu;
const DOUBLED = /([a-z])\1+/g;
const CAPITAL = /^\p{Lu}/u;

/** Spellings that sound alike become one: "Kashmeer" and "Kashmir", "Laddakh" and "Ladakh". */
const fold = (text: string) =>
  text
    .normalize("NFKD")
    .replace(LATIN_ACCENT, "$1")
    .toLowerCase()
    .replaceAll("ee", "i")
    .replaceAll("oo", "u")
    .replace(DOUBLED, "$1");

const wordsOf = (text: string): Word[] =>
  [...text.matchAll(WORD)].map(({ 0: word, index }) => ({
    end: index + word.length,
    folded: fold(word),
    isCapital: CAPITAL.test(word),
    start: index,
  }));

/* Places */

interface Place {
  /** A country or a state, which can stand after a place in it: "Munnar, Kerala". */
  isRegion: boolean;
  name: string;
}
interface Mention extends Place {
  end: number;
  start: number;
}
const LONGEST_NAME = 5;
let placesByName: Map<string, Place> | undefined;

function places() {
  placesByName ??= new Map(
    writtenPlaces().map(({ isRegion, name, written }) => [
      wordsOf(written)
        .map(({ folded }) => folded)
        .join(" "),
      { isRegion, name },
    ])
  );
  return placesByName;
}

/** True when one letter is added, missing, wrong or swapped with the next. */
function isOneSlip(left: string, right: string) {
  if (Math.abs(left.length - right.length) > 1) {
    return false;
  }
  let at = 0;
  while (at < left.length && left[at] === right[at]) {
    at += 1;
  }
  const [a, b] = [left.slice(at), right.slice(at)];
  return (
    a.slice(1) === b.slice(1) ||
    a.slice(1) === b ||
    a === b.slice(1) ||
    (a[0] === b[1] && a[1] === b[0] && a.slice(2) === b.slice(2))
  );
}

const SLIP_LENGTH = 7;

/** A long name with one slip in it, when only one place is that near. */
function nearPlace(folded: string) {
  if (folded.length < SLIP_LENGTH) {
    return;
  }
  const near = new Map(
    [...places()]
      .filter(([name]) => name[0] === folded[0] && name.length >= SLIP_LENGTH)
      .filter(([name]) => isOneSlip(name, folded))
      .map(([, place]) => [place.name, place])
  );
  return near.size === 1 ? [...near.values()][0] : undefined;
}

/** Also a bird and first names: these need a capital letter, or a word like "to" before them. */
const EVERYDAY_NAMES = new Set(["Georgia", "Guinea", "Jordan", "Türkiye", "Turkey"]);
const GOES_THERE = /\b(?:to|in|visit|visiting|around|for)\s*$/i;

const IS_A_PERSON =
  /\b(?:friends?|brother|sister|son|cousin|colleague|boss|husband|wife|mr|named|called|i'?m|i am|name is)\s*$/i;

/** "a trip to Svaneti": a name no list has, when the visitor wrote it as a name. */
const UNLISTED =
  /\b(?:(?:trip|travel(?:l?ing)?|go|going|fly|flying|holidays?|vacation|tour|honeymoon|heading|yatra)\s+(?:to|in|around)|visit(?:ing)?)\s+(\p{Lu}[\p{L}\p{M}'’-]+(?:\s+\p{Lu}[\p{L}\p{M}'’-]+){0,2})(?!\p{L})/gu;
/** "Varanasi and Vindhyachal": the rest of a list that began with a known place. */
const UNLISTED_NEXT = /^\s+(?:and|or|&)\s+(\p{Lu}[\p{L}\p{M}'-]+)/u;
const NOT_A_PLACE =
  /\b(?:citius|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|\w+day|christmas|diwali|holi|easter|eid|new|year|my|our|the|your|i|a|an|and|or|office|summer|winter|spring|autumn|monsoon|mom|mum|dad|family|we|us|he|she|they|it|is|are|please|can|do|what|how)\b|'s\b/i;
const SMALL_WORD = /(?:^|\s)\p{Ll}/gu;

function unlistedMentions(text: string, known: readonly Mention[]): Mention[] {
  // In a message written all in capitals a capital letter says nothing.
  if ((text.match(SMALL_WORD) ?? []).length < 2) {
    return [];
  }
  const named = [...text.matchAll(UNLISTED)].map(({ 0: all, 1: name = "", index }) => ({
    end: index + all.length,
    name,
  }));
  const next = known.flatMap((mention) => {
    const { 0: all = "", 1: name = "" } = UNLISTED_NEXT.exec(text.slice(mention.end)) ?? [];
    return name ? [{ end: mention.end + all.length, name }] : [];
  });
  return [...named, ...next].flatMap(({ end, name }) => {
    const start = end - name.length;
    const isKnown = known.some((mention) => mention.start < end && mention.end > start);
    return isKnown || NOT_A_PLACE.test(name) ? [] : [{ end, isRegion: false, name, start }];
  });
}

/** Only Latin and Hindi letters: in other scripts a "not" would go unseen. */
const UNREAD = /[^\p{Script=Latin}\p{Script=Devanagari}\p{Script=Common}\p{Script=Inherited}]/u;

/** The longest name that starts at a word, and how many words it takes. */
function placeAt(words: readonly Word[], at: number) {
  for (let length = Math.min(LONGEST_NAME, words.length - at); length > 0; length -= 1) {
    const name = words.slice(at, at + length).map(({ folded }) => folded);
    const place = places().get(name.join(" "));
    if (place) {
      return { length, place };
    }
  }
  return { length: 1, place: nearPlace(words[at]?.folded ?? "") };
}

function isMeant(place: Place, isCapital: boolean, before: string) {
  return (
    !EVERYDAY_NAMES.has(place.name) ||
    GOES_THERE.test(before) ||
    (isCapital && !IS_A_PERSON.test(before))
  );
}

function mentionsIn(text: string): Mention[] {
  if (UNREAD.test(text)) {
    return [];
  }
  const words = wordsOf(text);
  const found: Mention[] = [];
  let at = 0;
  while (at < words.length) {
    const { length, place } = placeAt(words, at);
    const [first, last] = [words[at], words[at + length - 1]];
    if (first && last && place && isMeant(place, first.isCapital, text.slice(0, first.start))) {
      found.push({ ...place, end: last.end, start: first.start });
    }
    at += length;
  }
  return [...found, ...unlistedMentions(text, found)].sort((a, b) => a.start - b.start);
}

/* What is said of a place */

const CLAUSE_END = /[.!?;:\n।]|\b(?:(?<!\bany(?:thing|where) )but|however|lekin|though)\b/gi;
/** What stands between the names of one list: "Bali, Goa or Phuket". */
const LIST_LINK = /^\s*(?:,\s*(?:and|or|nor)?|and|or|nor|&|\/|\+|aur|ya|और|या)\s*$/i;
const HAS_WORD_LINK = /and|or|nor|aur|ya|और|या|&/i;

/** Words that hold a "not" and turn nothing down. */
const HARMLESS_NOT =
  /\b(?:not (?:sure|only|just|yet|decided)|why not|why don'?t we|(?:don'?t|do not) (?:know|mind|forget|want to miss)|can(?:'?t|not) (?:decide|wait|choose)|no (?:idea|problem|preference|rush|worries)|(?:never|not|haven'?t|hasn'?t) (?:ever )?(?:been|visited|seen))\b/gi;
const TURNED_DOWN =
  /(?:\b(?:not|no|never|don'?t|doesn'?t|didn'?t|won'?t|wouldn'?t|can'?t|cannot|isn'?t|except|excluding|without|skip|avoid|instead of|rather than|other than|apart from|aside from|(?:anything|anywhere) but|tired of|bored (?:of|with)|sauf|pas|nicht|keine?n?|salvo|excepto|menos|non|niet|geen|nie|tidak|bukan|jangan)\b|(?<!\p{L})(?:नहीं|não|không)(?!\p{L}))/iu;
const IN_PLACE_OF = /\b(?:instead of|rather than)\b[^,]*$/i;
const TURNED_DOWN_AFTER =
  /^\s*(?:(?:is|are|was|seems?|looks?|sounds?|feels?|would be)(?: \w+)? too\b|(?:is|are)(?:n'?t| not| out\b)|won'?t|doesn'?t|(?:\S+\s+){0,2}(?:(?:nahi|nahin|nahee?n?|mat)\b|नहीं|नही))|^\s*(?:नको)/i;
const COMES_FROM =
  /\b(?:from|leaving|departing|based (?:in|out of)|liv(?:e|es|ing) in|resident of|(?:we|i|they)(?:'?re|'?m| are| am) (?:in|at)|start(?:ing)? (?:in|at)|out of|via)\s*$/i;
/** Also the first of two places: "Bangalore to Ooty". */
const COMES_FROM_AFTER = /^\s*(?:se\b|से(?!\p{L})|to\s+\p{L})/iu;
const BEEN_THERE =
  /\b(?:been (?:to|in)|went to|visited|loved|enjoyed|similar to|(?:something|somewhere|places?|anything|anywhere) like|(?:was|were) in|(?:back|returned) from|did|done|seen)\s*$/i;
/** An answer to one's own question: "Bali? Maybe not." */
const ANSWERED_NO =
  /^[\s?!.,-]*(?:(?:maybe|probably|perhaps|actually)\s+)?(?:not|no|nope|nah)(?:\s+(?:thanks|thank you|really))?\s*(?:[.,!?;]|$)/i;
const BEEN_THERE_AFTER = /^\s*(?:last (?:year|month|summer|winter|week|time)|already)\b/i;
const ABOUT_THE_OFFICE = /\b(?:offices?|branch(?:es)?|phone|telephone|address(?:es)?)\b/i;

type Role = "aside" | "turned down" | "wanted";

function roleOf(before: string, after: string, clause: string): Role {
  const said = before.replace(HARMLESS_NOT, " ");
  if (TURNED_DOWN.test(said) || TURNED_DOWN_AFTER.test(after)) {
    return "turned down";
  }
  const isAside =
    COMES_FROM.test(before) ||
    COMES_FROM_AFTER.test(after) ||
    (BEEN_THERE.test(before) && said === before) ||
    BEEN_THERE_AFTER.test(after) ||
    ABOUT_THE_OFFICE.test(clause);
  return isAside ? "aside" : "wanted";
}

interface Said extends Mention {
  clause: string;
  role: Role;
}

/** The words around a place that speak of it: its sentence, and there only up to the next commas. */
function scopeOf(text: string, { end, start }: Mention) {
  const ends = [...text.matchAll(CLAUSE_END)].map(({ 0: mark, index }) => ({
    from: index,
    to: index + mark.length,
  }));
  const comma = text.indexOf(",", end);
  const last = ends.find(({ from }) => from >= end)?.from ?? text.length;
  return {
    from: Math.max(
      ends.filter(({ to }) => to <= start).at(-1)?.to ?? 0,
      text.lastIndexOf(",", start - 1) + 1
    ),
    to: comma < 0 ? last : Math.min(last, comma),
  };
}

/** What the place before it in a list says of a place: "not Bali, Goa or Phuket", "from Delhi and Pune". */
function roleInList(text: string, previous: Said, mention: Mention, next?: Mention): Role {
  const link = text.slice(previous.end, mention.start);
  if (previous.role === "wanted" || !LIST_LINK.test(link)) {
    return "wanted";
  }
  if (
    HAS_WORD_LINK.test(link) ||
    (next && HAS_WORD_LINK.test(text.slice(mention.end, next.start)))
  ) {
    return previous.role;
  }
  // "not Bali, Goa" can mean either. "Instead of Bali, Goa" cannot.
  return previous.role === "turned down" && !IN_PLACE_OF.test(text.slice(0, previous.start))
    ? "aside"
    : "wanted";
}

function saidOf(text: string): Said[] {
  const mentions = mentionsIn(text);
  const said: Said[] = [];
  for (const [index, mention] of mentions.entries()) {
    const { from, to } = scopeOf(text, mention);
    const clause = text.slice(from, to);
    const previous = said.at(-1);
    let role: Role = ANSWERED_NO.test(text.slice(mention.end))
      ? "turned down"
      : roleOf(text.slice(from, mention.start), text.slice(mention.end, to), clause);
    if (role === "wanted" && previous) {
      role = roleInList(text, previous, mention, mentions[index + 1]);
    }
    said.push({ ...mention, clause, role });
  }
  return said;
}

/* What the visitor wants, over the whole talk */

const WANTS =
  /\b(?:want|wants|wish|like to|love to|plan|plans|planning|think(?:ing)? of|interested in|trip|holidays?|vacation|honeymoon|tour|yatra|travel(?:l?ing)?|going|go|visit|fly|book|let'?s|prefer|rather|decided|choose|chose|final|need|package|jana|jaana|chalna|offsite|conference|wedding)\b|जाना|चाहते|चाहता|चाहती/i;
const CHOSEN_ANYWAY =
  /\b(?:instead|actually|decided|prefer|let'?s|(?:i|we)(?:'?d| would)? (?:want|like|love)|(?:i|we)(?:'?m|'?re| am| are) (?:planning|going|thinking))\b/i;
const ASKS =
  /\?|^\s*(?:what|when|how|is|are|do|does|did|can|could|which|where|why|who|should|tell me|any)\b/i;
const ADDS = /\b(?:also|too|as well|add|plus|along with|bhi)\b|भी/i;
const EITHER = /\b(?:or|vs|versus|than|either|between|compare|ya)\b|या/i;
const CORRECTS =
  /\b(?:actually|wait|sorry|scratch that|make (?:it|that)|on second thoughts?)\b|\bno\s*[,.!-]/i;
const STARTS_OVER =
  /\b(?:some(?:where|place) else|(?:a different|another) (?:place|destination)|neither|none of (?:these|those|them)|forget (?:it|that|about it)|not there)\b/i;

interface Choice {
  isChosen: boolean;
  isEither: boolean;
  names: string[];
}

const PLACE_IN_REGION = /^\s*(?:,|,?\s+in|\()\s*$/i;

/** The places wanted in one message, "Bali, Indonesia" as one. */
function wantedIn(text: string, said: readonly Said[]) {
  const wanted: Said[] = [];
  for (const mention of said) {
    const previous = wanted.at(-1);
    const between = previous ? text.slice(previous.end, mention.start) : "";
    if (mention.role !== "wanted") {
      if (previous && CORRECTS.test(between) && mention.role === "turned down") {
        wanted.length = 0;
      }
    } else if (
      previous &&
      PLACE_IN_REGION.test(between) &&
      mention.isRegion &&
      !previous.isRegion
    ) {
      wanted[wanted.length - 1] = {
        ...previous,
        end: mention.end,
        name: `${previous.name}, ${mention.name}`,
      };
    } else {
      if (previous && CORRECTS.test(between)) {
        wanted.length = 0;
      }
      wanted.push(mention);
    }
  }
  const names = [...new Set(wanted.map(({ name }) => name))];
  return names.length > 1 ? names.filter((name) => name !== "India") : names;
}

/** Places in one breath, "Srinagar and then Gulmarg", are one trip; other pairs are a choice. */
const ONE_TRIP = /^[\s,]*(?:(?:and|then|with|plus|aur|और|&|\+)[\s,]*)*$/i;

function isAlternative(text: string, said: readonly Said[]) {
  const wanted = said.filter(({ role }) => role === "wanted");
  return (
    EITHER.test(text) ||
    wanted.some((mention, index) => {
      const next = wanted[index + 1];
      return next !== undefined && !ONE_TRIP.test(text.slice(mention.end, next.start));
    })
  );
}

const isSamePlace = (left: string, right: string) =>
  left === right || left.startsWith(`${right}, `) || right.startsWith(`${left}, `);

/** The names that are none of the others. */
const without = (names: readonly string[], others: readonly string[]) =>
  names.filter((name) => !others.some((other) => isSamePlace(name, other)));

function nextChoice(choice: Choice, text: string): Choice {
  const said = saidOf(text);
  const refused = said.filter(({ role }) => role === "turned down").map(({ name }) => name);
  const kept = STARTS_OVER.test(text) ? [] : without(choice.names, refused);
  const before = { ...choice, isChosen: choice.isChosen && kept.length > 0, names: kept };
  const names = without(wantedIn(text, said), refused);
  if (names.length === 0) {
    return before;
  }
  const more = without(names, kept);
  const isEither = isAlternative(text, said);
  if (ADDS.test(text) && kept.length > 0) {
    return { ...before, isEither: isEither || before.isEither, names: [...kept, ...more] };
  }
  const clauses = said.filter(({ role }) => role === "wanted").map(({ clause }) => clause);
  const isChosen =
    CHOSEN_ANYWAY.test(text) ||
    (!ASKS.test(text) && (refused.length > 0 || clauses.some((clause) => WANTS.test(clause))));
  if (isChosen) {
    return { isChosen, isEither, names };
  }
  // Somebody who has said where they want to go can still ask about another place.
  return before.isChosen || more.length === 0
    ? before
    : { isChosen: false, isEither: isEither || kept.length > 0, names: [...kept, ...more] };
}

function destinationOf(texts: readonly string[]) {
  let choice: Choice = { isChosen: false, isEither: false, names: [] };
  for (const text of texts) {
    choice = nextChoice(choice, text);
  }
  const { isEither, names } = choice;
  if (names.length > MOST_PLACES) {
    return "";
  }
  const last = names.at(-1) ?? "";
  return names.length > 1
    ? `${names.slice(0, -1).join(", ")} ${isEither ? "or" : "and"} ${last}`
    : last;
}

/* How many people */

const NUMBER_WORDS =
  "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split(
    " "
  );
const NUMBER = `(\\d{1,4}|${NUMBER_WORDS.join("|")})`;
const PEOPLE =
  "(?:people|persons?|pax|travell?ers?|guests?|delegates|participants|pilgrims|yatris|log|लोग)";
const HOW_MANY = [
  new RegExp(`(?<![\\d.,/-])\\b${NUMBER}\\s+(?:${PEOPLE}(?!\\p{L})|of us\\b)`, "giu"),
  new RegExp(`\\b(?:group|family|party|team) of ${NUMBER}\\b(?!\\s*(?:-|to|or)\\s*\\d)`, "giu"),
  new RegExp(
    `\\bwe(?:'re| are| will be|'ll be) ${NUMBER}\\b(?=\\s*(?:$|[.,!;]|in\\b|and\\b|from\\b|travell?ing\\b|going\\b|adults\\b))(?!\\s*adults)`,
    "giu"
  ),
];
const ADULTS = new RegExp(`\\b${NUMBER}\\s+adults?\\b`, "iu");
const CHILDREN = new RegExp(
  `\\b(an?|${NUMBER.slice(1, -1)})\\s+(?:children|child|kids?|infants?|babies|baby)\\b`,
  "giu"
);
const ALONE =
  /\b(?:travell?ing|going|go|trip)\s+(?:alone|solo)\b|\bsolo (?:trip|travell?er)\b|\bjust me\b/i;
/** "4 or 5 people", "10-12 pax", "at least 20 people": no one number. */
const NO_ONE_NUMBER = new RegExp(
  `${NUMBER}\\s*(?:-|–|to|or)\\s*${NUMBER}\\s+(?:${PEOPLE}|adults?|of us)|(?:of|are)\\s+${NUMBER}\\s*(?:-|–|to|or)\\s*${NUMBER}\\b|\\b(?:at least|minimum|maximum|up to|more than|less than|over|under)\\b[^.?!]*${NUMBER}`,
  "iu"
);
const MOST_PEOPLE = 1000;

const numberFrom = (word: string) =>
  Number(word) || NUMBER_WORDS.indexOf(word.toLowerCase()) + 1 || 1;

/** The number of people in one message: undefined when it says nothing of it, "" when it is unclear. */
function peopleIn(text: string) {
  if (NO_ONE_NUMBER.test(text)) {
    return "";
  }
  const adults = ADULTS.exec(text)?.[1];
  const children = [...text.matchAll(CHILDREN)].map(([, count = "1"]) => numberFrom(count));
  if (adults) {
    return String(children.reduce((sum, count) => sum + count, numberFrom(adults)));
  }
  const counts = new Set(
    HOW_MANY.flatMap((pattern) => [...text.matchAll(pattern)].map(([, count = ""]) => count))
      .map(numberFrom)
      .filter((count) => count <= MOST_PEOPLE)
  );
  if (counts.size === 0 && ALONE.test(text)) {
    return "1";
  }
  if (counts.size === 0) {
    return;
  }
  return counts.size === 1 ? String([...counts][0]) : "";
}

/* When */

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH =
  "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const DAY = "(\\d{1,2})(?:st|nd|rd|th)?";
const YEAR = "(?:,?\\s+(20\\d{2})\\b)?";
const UNTIL = "(?:\\s*(?:-|–|to|till|until)\\s*\\d{1,2}(?:st|nd|rd|th)?)?";
const DAY_FIRST = new RegExp(
  `(?<![\\d/.-])\\b${DAY}${UNTIL}(?:\\s+of)?\\s+${MONTH}\\b${YEAR}`,
  "giu"
);
const MONTH_FIRST = new RegExp(`\\b${MONTH}\\.?\\s+${DAY}(?!\\d|:)${UNTIL}${YEAR}`, "giu");
const ISO = /\b(20\d{2})-(\d{2})-(\d{2})\b/g;
const SLASHED = /\b(\d{1,2})[/.-](\d{1,2})[/.-](20\d{2})\b/g;
/** Dates that are not the day the trip starts. */
const OTHER_DATE =
  /\b(?:expir\w*|valid\w*|born|birthday|anniversary|before|after|by|until|till|not|except|return(?:ing)?|(?:come|coming|be|get) back|end(?:s|ing)?|between)\b[^.!?;]{0,24}$/i;
const LINKS_END =
  /^\s*(?:-|–|to|till|until)\s*$|\b(?:leav(?:e|ing)|depart\w*|return\w*|check ?out|fly(?:ing)? (?:home|back))\b[^.!?]{0,12}$/i;

function isoDate(year: number, month: number, day: number) {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? date.toISOString().slice(0, 10)
    : null;
}

interface WrittenDate {
  day: number;
  end: number;
  month: number;
  start: number;
  year: number | null;
}

const monthNumber = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;

function datesIn(text: string): WrittenDate[] {
  const read = (pattern: RegExp, build: (parts: string[]) => (number | null)[]) =>
    [...text.matchAll(pattern)].map((match) => {
      const [day, month, year] = build(match.map((part) => part ?? ""));
      return {
        day: day ?? 0,
        end: match.index + match[0].length,
        month: month ?? 0,
        start: match.index,
        year: year || null,
      };
    });
  return [
    ...read(DAY_FIRST, ([, day, month = "", year]) => [
      Number(day),
      monthNumber(month),
      Number(year),
    ]),
    ...read(MONTH_FIRST, ([, month = "", day, year]) => [
      Number(day),
      monthNumber(month),
      Number(year),
    ]),
    ...read(ISO, ([, year, month, day]) => [Number(day), Number(month), Number(year)]),
    // 05/06 is May in one country and June in another, so only a day over 12 settles it.
    ...read(SLASHED, ([, first, second, year]) => {
      const [a, b] = [Number(first), Number(second)];
      if (a > 12 || a === b) {
        return [a, b, Number(year)];
      }
      return b > 12 ? [b, a, Number(year)] : [0, 0, null];
    }),
  ].sort((a, b) => a.start - b.start);
}

/** The first day of the trip in one message: undefined when it names none, "" when it is unclear. */
function startDateIn(text: string, today: string) {
  const starts: string[] = [];
  let previousEnd = -1;
  for (const { day, end, month, start, year } of datesIn(text)) {
    const between = previousEnd < 0 ? null : text.slice(previousEnd, start);
    const isEndOfTrip = between !== null && LINKS_END.test(between);
    if (!(isEndOfTrip || OTHER_DATE.test(text.slice(0, start)))) {
      const thisYear = Number(today.slice(0, 4));
      const [soonest, later] = year
        ? [isoDate(year, month, day), null]
        : [isoDate(thisYear, month, day), isoDate(thisYear + 1, month, day)];
      const date = [soonest, later].find((option) => option && option >= today);
      starts.push(date ?? "");
    }
    previousEnd = end;
  }
  const different = new Set(starts);
  if (different.size === 0) {
    return;
  }
  return different.size === 1 ? starts[0] : "";
}

/* The talk */

/** The newest message that says anything of it decides. */
function newest(texts: readonly string[], read: (text: string) => string | undefined) {
  for (const text of [...texts].reverse()) {
    const value = read(text);
    if (value !== undefined) {
      return value;
    }
  }
  return "";
}

/** `today` is the visitor's own date, as "2027-02-09": a day without a year is the next one to come. */
export function tripFromTalk(messages: readonly TalkMessage[], today: string): TripFromTalk {
  const texts = messages
    .filter(({ role }) => role === "user")
    .map(({ parts }) =>
      parts
        .map(({ text }) => text ?? "")
        .join("\n")
        .replaceAll("’", "'")
    );
  if (texts.length === 0) {
    return NOTHING;
  }
  return {
    destination: destinationOf(texts),
    paxCount: newest(texts, peopleIn),
    travelStartDate: newest(texts, (text) => startDateIn(text, today)),
  };
}
