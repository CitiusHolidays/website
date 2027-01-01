import { type Place, placesByName } from "./places";

/**
 * What a visitor plainly said about their trip, for the contact form. It reads only their own messages,
 * in their browser, and asks nobody. It is careful rather than clever: a field is filled in only when
 * the whole talk names one thing for it and has no word of doubt. Otherwise it stays empty.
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

const SPACES = /\s+/;
const wordSet = (words: string) => new Set(words.trim().split(SPACES));

/** Words that ask for a trip. One must stand in a message that names the place. */
const WANTS = wordSet(`
want wants wanna need looking plan planning trip trips tour tours package packages yatra darshan holiday holidays
vacation honeymoon visit visiting travel travelling traveling go going explore see book offsite event wedding
conference retreat hotel hotels rooms days nights jana jaana jaane chahiye chalna nikalna ghumna ghumne bhejna
karna जाना चाहिए चाहते चाहता चाहती यात्रा दर्शन घूमना
`);
/**
 * The other words a plain wish is made of. A word that is on neither list can refuse, doubt, change or mean
 * something else ("nah", "invoice", "Hampta", "my husband says..."), so the form then stays empty.
 */
const PLAIN = wordSet(`
a about advise all also am an and any april are arrange as ask at available best beautiful budget can card citius
contact cost costs could create customise customize d date dates day departure detail details do does each email
family few first flight flights for friend friends from fully fun get give good great group hello help hey hi how i
idea ideas in include included interested is it itinerary june july kindly know let like list ll long looks love m
make many march may me months month most much my name new next night of ok okay on one our out parents husband wife people
per person persons perfect please possible price prices pricing private quote questions quotation re reach ready roughly
route s safe season see send share should show some start starting starts stay suggest summer sure tell thank thanks
that the their then there these thinking this those ticket tickets time to total total train transfer up us useful
very visa we weather week weeks what when where which will winter with would year yes you your
altitude beach beaches bike blossom cheap cherry clothes cold combo currency fitness food grandparents health
helicopter hot insurance luxury medical mountains pack permit permits snow solo temple temples veg vegetarian wear
corporate team mice incentive pilgrimage pilgrims students delegates guests adults adult kids kid children child
couple couples infant baby senior citizens pax ppl traveller travellers traveler travelers r star rs inr rupees
ka ke ki ko kya hai hain ho hum hume humein mujhe mera mere meri apne aur se mein main par log logon logo kitna kitne
kitni kab kaise batao bataye bataiye bhi liye ek do din raat namaste ji
हम हमें मुझे मेरे मेरी अपने और से में के का की को है हैं लोग लिए दिन रात कब कैसे कितना कितने
`);
/** These are plain, and touch the number of people or the date. */
const PEOPLE_DOUBT = wordSet(`
each per also bhi some few kids kid children child couple couples infant baby senior about
`);
const DATE_DOUBT = wordSet("visa train reach get");

const NUMBER_WORDS = ["two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const WORD = /[\p{L}\p{M}\p{N}]+/gu;
const HAS_DIGIT = /^\d/;

const wordsOf = (text: string) => (text.match(WORD) ?? []).map((word) => word.toLowerCase());
const hasOneOf = (texts: readonly string[], words: ReadonlySet<string>) =>
  texts.some((text) => wordsOf(text).some((word) => words.has(word)));

/* The place */

const LONGEST_NAME = 4;
const FROM = /\bfrom\s+$/i;
const FROM_AFTER = /^\s+(?:se|से)(?!\p{L})/iu;
const TO = /\bto\s+$/i;
/**
 * "Citius Mumbai", "are you in Mumbai", "New places", "my friend Sydney", "we're in Pune", "like Bali",
 * "This is Paris", "Thanks, Paris".
 */
const NOT_THAT =
  /(?:\b(?:citius|(?:you|citius) in|new|like|with|friend|wife|husband|mr|am|m|this is|name is|see you in|and i)|\b(?:thanks|thank you)[\s,]*|\b(?:is|are|am|re|m|stay|start|starting|parents|family|team|group) in)\s+$/i;
/** "Delhi team", "the Bali of India", "Paris my wife", "Bengaluru to Ooty". */
const NOT_THAT_AFTER =
  /^\s+(?:to|of|my|ji|is my|and i|and me|team|corporate|group|family|friends|people|students|adults|train|flights?|departure)(?!\p{L})/iu;
const LISTED = /^\s*(?:,|and|aur|और|&|\+|\/)\s*$/i;
const IN_REGION = /^\s*(?:,|in)?\s*$/i;

let known: Map<string, Place> | undefined;

interface Mention extends Place {
  after: string;
  before: string;
  end: number;
  start: number;
}

function mentionsIn(text: string): Mention[] {
  known ??= placesByName();
  const words = [...text.matchAll(WORD)].map(({ 0: word, index }) => ({
    end: index + word.length,
    index,
    word: word.toLowerCase(),
  }));
  const found: Mention[] = [];
  let next = 0;
  for (const [at, { index: start }] of words.entries()) {
    for (let length = at < next ? 0 : LONGEST_NAME; length > 0; length -= 1) {
      const name = words.slice(at, at + length);
      const place = known.get(name.map(({ word }) => word).join(" "));
      if (place) {
        const end = name.at(-1)?.end ?? start;
        found.push({ ...place, after: text.slice(end), before: text.slice(0, start), end, start });
        next = at + name.length;
        break;
      }
    }
  }
  return found;
}

/** Nothing but places, plain words, numbers and months. */
function isPlain(text: string) {
  const rest = mentionsIn(text).reduceRight(
    (left, { end, start }) => `${left.slice(0, start)} ${left.slice(end)}`,
    text
  );
  return wordsOf(rest).every(
    (word) =>
      WANTS.has(word) ||
      PLAIN.has(word) ||
      HAS_DIGIT.test(word) ||
      IS_MONTH.test(word) ||
      NUMBER_WORDS.includes(word)
  );
}

function destinationOf(messages: readonly string[]) {
  const named = new Map<string, Mention>();
  let isWanted = false;
  let inRegion = "";
  for (const text of messages) {
    const all = mentionsIn(text);
    // Where they start is not where they go.
    const isStart = ({ after, before }: Mention) => FROM.test(before) || FROM_AFTER.test(after);
    const mentions = all.filter((mention) => !isStart(mention));
    // "From Delhi and Pune": the second one is no wish either.
    const isListOfStarts = all.some((mention, index) => {
      const next = all[index + 1];
      return next && isStart(mention) && LISTED.test(text.slice(mention.end, next.start));
    });
    const isElse = ({ after, before }: Mention) =>
      NOT_THAT.test(before) || NOT_THAT_AFTER.test(after);
    if (isListOfStarts || mentions.some(isElse)) {
      return "";
    }
    for (const [index, mention] of mentions.entries()) {
      const next = mentions[index + 1];
      if (next?.name === mention.inside && IN_REGION.test(text.slice(mention.end, next?.start))) {
        inRegion = `${mention.name}, ${next?.name}`;
      }
      named.set(mention.name, mention);
    }
    isWanted ||=
      mentions.length > 0 &&
      (hasOneOf([text], WANTS) ||
        datesIn(text).length > 0 ||
        mentions.some(({ before }) => TO.test(before)));
  }
  const places = [...named.values()];
  // "Kerala" and later "Munnar" is a trip to Kerala. Any other second place is a doubt.
  const whole = places.find(({ name }) =>
    places.every((other) => other.name === name || other.inside === name)
  );
  if (!(isWanted && whole)) {
    return "";
  }
  return places.length === 2 && inRegion ? inRegion : whole.name;
}

/* How many people */

const NUMBER = `(\\d{1,3}|${NUMBER_WORDS.join("|")})`;
const PEOPLE = "(?:people|ppl|persons?|pax|travell?ers|guests|delegates|adults|students|log|लोग)";
const COUNTS = [
  new RegExp(`(?<![\\d.,/-])\\b${NUMBER} ?(?:${PEOPLE}(?![\\p{L}\\p{M}])|of us\\b)`, "giu"),
  new RegExp(`\\b(?:group|family|party|team) of ${NUMBER}\\b(?: (?:friends|${PEOPLE}))?`, "giu"),
  // "We are 60, retired" is an age.
  new RegExp(`\\bwe(?:'re| are| r) (1?\\d|${NUMBER_WORDS.join("|")})(?=\\s*(?:$|[.,!]))`, "giu"),
];
/** "4 people and my parents", "2 people are vegetarian", "4 people per car", "about 20 people". */
const NOT_ALL =
  /^\s*(?:(?:and|plus|with|aur|\+|&)\s+(?:my|our|his|her|their|an?|one|some|mera|meri|mere|\d)|(?:are|is|have|has|need|needs|will|can|who|per|want|in (?:one|a|each))\b(?!\s+(?:travel|going|total|all)))/i;
const ROUGHLY = /\b(?:around|about|over|under|some|only|first|other)\s*$/i;
/** Numbers of something else. Any that is left may be a new number of people. */
const OTHER_NUMBER =
  /\b(?:\d+|two|three|four|five|six|seven|eight|nine|ten)[ -]?(?:days?|nights?|din|raat|weeks?|months?|years?|yrs?|hours?|km|star|rooms?|citizens|k|lakhs?|am|pm)\b|\b(?:20\d\d|\d{5,})\b/gi;
const ANY_NUMBER = /\d|\b(?:two|three|four|five|six|seven|eight|nine|ten)\b/i;

function peopleOf(messages: readonly string[]) {
  const counts = new Set<number>();
  for (const text of messages) {
    let rest = datesIn(text).reduce((left, { written }) => left.replace(written, " "), text);
    for (const pattern of COUNTS) {
      for (const { 0: said, 1: count = "", index } of rest.matchAll(pattern)) {
        const isPart =
          NOT_ALL.test(rest.slice(index + said.length)) || ROUGHLY.test(rest.slice(0, index));
        counts.add(isPart ? 0 : Number(count) || NUMBER_WORDS.indexOf(count.toLowerCase()) + 2);
      }
      rest = rest.replace(pattern, " ");
    }
    if (ANY_NUMBER.test(rest.replace(OTHER_NUMBER, " "))) {
      return "";
    }
  }
  const [count] = counts;
  return counts.size === 1 && count && !hasOneOf(messages, PEOPLE_DOUBT) ? String(count) : "";
}

/* When */

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH =
  "(?<month>jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const IS_MONTH = new RegExp(`^${MONTH}$`, "i");
const DAY = "(?<day>\\d{1,2})(?:st|nd|rd|th)?";
/** A year or an end after it: "2 may drop out" and "March 4 people" are no dates. */
const CLOSED = "(?:,? (?<year>20\\d\\d)\\b|(?=\\s*(?:$|[.,!?;)\\n]| ko\\b| for\\b| se\\b)))";
const DATES = [
  new RegExp(`\\b${DAY}(?: of)? ${MONTH}\\b${CLOSED}`, "giu"),
  new RegExp(`\\b${MONTH} ${DAY}${CLOSED}`, "giu"),
  /\b(?<day>\d{1,2})[/.-](?<month>\d{1,2})[/.-](?<year>20\d\d)\b/g,
  /\b(?<year>20\d\d)-(?<month>\d\d)-(?<day>\d\d)\b/g,
];
const NOT_THE_START =
  /(?:\b(?:before|after|by|to|and|around|about|till|until)|[-–/&\d]|\d\w*,)\s*$/i;
const GOES_ON = /^\s*(?:[-–/&]|(?:to|and|till|until)\s+\d)/i;
const ISO_START = /^20/;
const LOOSE_DAY = /\b\d{1,2}(?:st|nd|rd|th)\b/i;

/** Every date with a day and a month. 05/06/2027 is May to some and June to others, so its month is 0. */
function datesIn(text: string) {
  return DATES.flatMap((pattern) =>
    [...text.matchAll(pattern)].map(({ 0: written, groups, index }) => {
      const [day, month] = [Number(groups?.day), Number(groups?.month)];
      const isUnclear = month > 0 && day <= 12 && day !== month && !ISO_START.test(written);
      return {
        day,
        isStart: !(
          isUnclear ||
          NOT_THE_START.test(text.slice(0, index)) ||
          GOES_ON.test(text.slice(index + written.length))
        ),
        month: month || MONTHS.indexOf(groups?.month?.slice(0, 3).toLowerCase() ?? "") + 1,
        written,
        year: Number(groups?.year ?? 0),
      };
    })
  );
}

function isoDate(year: number, month: number, day: number) {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 ? date.toISOString().slice(0, 10) : "";
}

/** "6th is fine", after "5 March". */
const hasLooseDay = (messages: readonly string[]) =>
  messages.some((text) =>
    LOOSE_DAY.test(datesIn(text).reduce((left, { written }) => left.replace(written, " "), text))
  );

function startOf(messages: readonly string[], today: string) {
  const dates = messages.flatMap(datesIn);
  const [date] = dates;
  // Another month, as in "or in June", is another wish. "may" and "mar" are also other words.
  const months = messages.flatMap(wordsOf).filter((word) => IS_MONTH.test(word) && word.length > 3);
  if (
    dates.length !== 1 ||
    !date?.isStart ||
    months.length > 1 ||
    hasLooseDay(messages) ||
    hasOneOf(messages, DATE_DOUBT)
  ) {
    return "";
  }
  const thisYear = Number(today.slice(0, 4));
  return (
    (date.year ? [date.year] : [thisYear, thisYear + 1])
      .map((year) => isoDate(year, date.month, date.day))
      .find((day) => day >= today) ?? ""
  );
}

/** `today` is the visitor's own date, as "2027-02-09": a day without a year is the next one to come. */
export function tripFromTalk(messages: readonly TalkMessage[], today: string): TripFromTalk {
  const said = messages
    .filter(({ role }) => role === "user")
    .map(({ parts }) =>
      parts
        .map(({ text }) => text ?? "")
        .join("\n")
        .replaceAll("’", "'")
    );
  if (!said.every(isPlain)) {
    return { destination: "", paxCount: "", travelStartDate: "" };
  }
  return {
    destination: destinationOf(said),
    paxCount: peopleOf(said),
    travelStartDate: startOf(said, today),
  };
}
