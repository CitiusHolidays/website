import {
  cleanDestinationGuide,
  DESTINATION_SECTION_KINDS,
  type DestinationGuideContent,
} from "@convex/lib/destinationGuide";
import {
  changedSinceCheck,
  tidyVisa,
  type VisaWritten,
  visaDay,
  visaProblems,
  visaPublishProblems,
  visaWords,
} from "@convex/lib/visaGuidance";
import { mapMutationError } from "@/lib/portal/runMutation";
import { type TripFigures, tripsLabel } from "./destinationWords";

/** The server's own limits. `guideText.test.ts` holds them against it. */
export const LIMITS = {
  body: 4000,
  intro: 600,
  matches: 20,
  name: 120,
  places: 30,
  rows: 30,
} as const;

export type SectionKind = (typeof DESTINATION_SECTION_KINDS)[number];
type StoredSection = DestinationGuideContent["sections"][number];

/** A pair or a place while it is written. `first` and `second` are its two fields, in order. */
export interface Line {
  first: string;
  key: string;
  second: string;
}

export interface SectionText {
  body: string;
  kind: SectionKind;
  /** The pairs of useful words and emergency numbers, or the places. Other sections have none. */
  lines: Line[];
  title: string;
}

/** The visa part while it is written. Its documents are one text, one on each line. */
export interface VisaText extends Omit<VisaWritten, "documents"> {
  documents: string;
}

/** A destination page as it is on screen, every section there whether it holds text or not. */
export interface GuideText {
  /** Typed into "Add a place" and not made one yet. It is saved as one, so it cannot be lost. */
  adding: string;
  intro: string;
  matches: string[];
  sections: SectionText[];
  title: string;
  visa: VisaText;
}

/** What two people can each change without touching the other's words. */
export type PartKey = SectionKind | "intro" | "matches" | "title" | "visa";

/** Something the server would refuse, at the field that needs it. */
export interface FieldProblem {
  field: string;
  message: string;
  part: PartKey;
}

const TITLES = {
  dressAndCustoms: "Dress and customs",
  emergencyNumbers: "Emergency numbers",
  food: "Food",
  gettingAround: "Getting around",
  money: "Money",
  places: "Places",
  plugsAndPhone: "Plugs and phone",
  usefulWords: "Useful words",
} satisfies Record<SectionKind, string>;
const PLAIN: DestinationGuideContent = { intro: "", matches: [], sections: [], title: "-" };
const NO_VISA: VisaText = {
  checkedOn: "",
  checkedWords: "",
  documents: "",
  forTravellersWith: "",
  howLong: "",
  whereToApply: "",
};
const WORD_BREAK = /[,\n]/;

const PART_KEYS: readonly PartKey[] = [
  "title",
  "intro",
  "matches",
  "visa",
  ...DESTINATION_SECTION_KINDS,
];

export const lineField = (key: string, side: "first" | "second") => `${key}-${side}`;
export const bodyField = (kind: SectionKind) => `body-${kind}`;
export const visaField = (name: keyof VisaText) => `visa-${name}`;
export type LinesKind = "emergencyNumbers" | "places" | "usefulWords";
/** Whether a section holds pairs or places under its note. */
export const isLinesKind = (kind: SectionKind): kind is LinesKind =>
  kind === "usefulWords" || kind === "emergencyNumbers" || kind === "places";

const linesOf = ({ kind, places = [], rows = [] }: StoredSection) =>
  kind === "places"
    ? places.map(({ mapQuery, name }) => ({
        first: name,
        second: mapQuery === name ? "" : mapQuery,
      }))
    : rows.map(({ label, value }) => ({ first: label, second: value }));

const visaTextOf = (visa: DestinationGuideContent["visa"]): VisaText =>
  visa
    ? {
        checkedOn: visa.checkedOn,
        checkedWords: visa.checkedWords ?? "",
        documents: visa.documents.join("\n"),
        forTravellersWith: visa.forTravellersWith,
        howLong: visa.howLong,
        whereToApply: visa.whereToApply,
      }
    : NO_VISA;

const visaOf = (text: VisaText): VisaWritten =>
  tidyVisa({ ...text, documents: text.documents.split("\n") });

/** The visa part as it is sent and as the phone shows it, or null while nothing is written. */
function writtenVisa(text: VisaText): VisaWritten | null {
  const visa = visaOf(text);
  return Object.values(visa).some(({ length }) => length > 0) ? visa : null;
}

/** The stored page as text to write in. A line keeps the key it had, so its field stays the same one. */
export function textOf(content: DestinationGuideContent, before?: GuideText): GuideText {
  const stored = new Map(content.sections.map((section) => [section.kind, section]));
  const was = new Map(before?.sections.map((section) => [section.kind, section]));
  return {
    adding: "",
    intro: content.intro,
    matches: content.matches,
    sections: DESTINATION_SECTION_KINDS.map((kind) => {
      const section = stored.get(kind);
      const lines = section ? linesOf(section) : [];
      const keys = was.get(kind)?.lines ?? [];
      return {
        body: section?.body ?? "",
        kind,
        lines: lines.map((line, index) => ({
          ...line,
          key: keys[index]?.key ?? `${kind}-${index}`,
        })),
        title: section?.title ?? TITLES[kind],
      };
    }),
    title: content.title,
    visa: visaTextOf(content.visa),
  };
}

/** A key no line of this section has. */
export function newLineKey({ kind, lines }: SectionText) {
  const used = new Set(lines.map(({ key }) => key));
  let number = lines.length;
  while (used.has(`${kind}-${number}`)) {
    number += 1;
  }
  return `${kind}-${number}`;
}

const placesIn = (words: string) =>
  words
    .split(WORD_BREAK)
    .map((word) => word.trim())
    .filter(Boolean);

/** Makes places of what is typed into "Add a place", without the ones that are there. */
export function withAdded({ adding, matches }: Pick<GuideText, "adding" | "matches">) {
  const known = new Set(matches.map((word) => word.toLowerCase()));
  const added = placesIn(adding).filter((word) => {
    const isNew = !known.has(word.toLowerCase());
    known.add(word.toLowerCase());
    return isNew;
  });
  return [...matches, ...added].slice(0, LIMITS.matches);
}

function storedSection({ body, kind, lines, title }: SectionText): StoredSection {
  if (kind === "places") {
    return {
      body,
      kind,
      places: lines.map(({ first, second }) => ({ mapQuery: second, name: first })),
      title,
    };
  }
  return {
    body,
    kind,
    rows: lines.map(({ first, second }) => ({ label: first, value: second })),
    title,
  };
}

/** What is sent to the server. */
export const contentOf = (text: GuideText): DestinationGuideContent => ({
  intro: text.intro,
  matches: withAdded(text),
  sections: text.sections.map(storedSection),
  title: text.title,
  // Never left out: to the server that would mean an editor that does not know this part.
  visa: writtenVisa(text.visa),
});

/** The server's own answer to one piece of the page. */
function refusal(content: DestinationGuideContent) {
  try {
    cleanDestinationGuide(content);
    return null;
  } catch (error) {
    return mapMutationError(error, "This cannot be saved.");
  }
}

function lineProblems(section: SectionText): FieldProblem[] {
  const { kind, lines } = section;
  return lines.flatMap((line) => {
    const first = line.first.trim();
    const second = line.second.trim();
    // The server drops a place without a name, with what was typed beside it. Say so instead.
    const message =
      kind === "places" && second && !first
        ? `"${second}" needs a name beside it`
        : refusal({ ...PLAIN, sections: [storedSection({ ...section, body: "", lines: [line] })] });
    if (!message) {
      return [];
    }
    const side = first && first.length <= LIMITS.name ? "second" : "first";
    return [{ field: lineField(line.key, side), message, part: kind }];
  });
}

/** Everything the server would refuse, in the order of the page. */
export function guideProblems(text: GuideText): FieldProblem[] {
  const title = refusal({ ...PLAIN, title: text.title });
  const intro = refusal({ ...PLAIN, intro: text.intro });
  const visa = writtenVisa(text.visa);
  return [
    ...(title ? [{ field: "title", message: title, part: "title" as const }] : []),
    ...(intro ? [{ field: "intro", message: intro, part: "intro" as const }] : []),
    ...(visa ? visaProblems(visa) : []).map(({ field, message }) => ({
      field: visaField(field),
      message,
      part: "visa" as const,
    })),
    ...text.sections.flatMap((section) => {
      const body = refusal({ ...PLAIN, sections: [storedSection({ ...section, lines: [] })] });
      return [
        ...(body ? [{ field: bodyField(section.kind), message: body, part: section.kind }] : []),
        ...lineProblems(section),
      ];
    }),
  ];
}

/** What the visa part still lacks before travellers can read it, in the order of its fields. */
export const publishProblems = ({ visa }: GuideText): FieldProblem[] =>
  visaPublishProblems(writtenVisa(visa)).map(({ field, message }) => ({
    field: visaField(field),
    message,
    part: "visa",
  }));

/** Whether the visa part's words changed after its day was put in, as the server remembers it. */
export function visaNeedsCheck(text: VisaText) {
  const visa = writtenVisa(text);
  return visa !== null && changedSinceCheck(visa);
}

/** The visa part with a day put in: it stands for the words there are now, also on the same day. */
export function withCheckedDay(text: VisaText, checkedOn: string): VisaText {
  const visa = { ...text, checkedOn };
  return { ...visa, checkedWords: checkedOn && visaWords(visaOf(visa)) };
}

/** What the phone shows of text that is still being written: no blank line and no half one. */
export function readableContent(text: GuideText) {
  return {
    intro: text.intro.trim(),
    sections: text.sections.flatMap((section) => {
      const body = section.body.trim();
      const lines = section.lines.filter(
        ({ first, second }) => first.trim() && (section.kind === "places" || second.trim())
      );
      return body || lines.length > 0 ? [{ ...storedSection({ ...section, lines }), body }] : [];
    }),
    title: text.title.trim(),
    visa: writtenVisa(text.visa) ?? undefined,
  };
}

/** One part as the server would keep it, to tell whether two versions of it are the same. */
function partValue(text: GuideText, part: PartKey) {
  if (part === "title" || part === "intro") {
    return text[part].trim();
  }
  if (part === "matches") {
    return JSON.stringify(withAdded(text).map((word) => word.trim().toLowerCase()));
  }
  if (part === "visa") {
    return JSON.stringify(writtenVisa(text.visa));
  }
  const section = text.sections.find(({ kind }) => kind === part);
  const lines = (section?.lines ?? [])
    .map(({ first, second }) => {
      const [name, other] = [first.trim(), second.trim()];
      return [name, part === "places" && other === name ? "" : other];
    })
    .filter(([first, second]) => first || second);
  return JSON.stringify([section?.body.trim() ?? "", lines]);
}

/** The parts in which two versions of the page differ. */
export const differingParts = (a: GuideText, b: GuideText) =>
  PART_KEYS.filter((part) => partValue(a, part) !== partValue(b, part));

/** `text` with the named parts as `other` has them. */
export function withParts(text: GuideText, other: GuideText, parts: readonly PartKey[]): GuideText {
  const taken = new Set(parts);
  const sections = new Map(other.sections.map((section) => [section.kind, section]));
  return {
    adding: taken.has("matches") ? other.adding : text.adding,
    intro: taken.has("intro") ? other.intro : text.intro,
    matches: taken.has("matches") ? other.matches : text.matches,
    sections: text.sections.map((section) =>
      taken.has(section.kind) ? (sections.get(section.kind) ?? section) : section
    ),
    title: taken.has("title") ? other.title : text.title,
    visa: taken.has("visa") ? other.visa : text.visa,
  };
}

export function partName(text: GuideText, part: PartKey) {
  switch (part) {
    case "title":
      return "Name";
    case "intro":
      return "Introduction";
    case "matches":
      return "Suggest it for trips to";
    case "visa":
      return "Visa";
    default:
      return text.sections.find(({ kind }) => kind === part)?.title ?? TITLES[part];
  }
}

const counted = (count: number, one: string) => `${count} ${count === 1 ? one : `${one}s`}`;

/** The section in one line, for its row while it is closed. Empty when nothing is written. */
export function sectionSummary({ body, kind, lines }: SectionText) {
  const written = lines.filter(({ first, second }) => first.trim() || second.trim());
  const names = written.map(({ first, second }) => {
    const [name, other] = [first.trim(), second.trim()];
    if (kind === "places") {
      return name || other;
    }
    return [name, other].filter(Boolean).join(kind === "usefulWords" ? ": " : " ");
  });
  const list = names.join(", ");
  const note = body.trim();
  if (kind === "places" && list) {
    return `${counted(written.length, "place")}: ${list}`;
  }
  return [note, list].filter(Boolean).join(" · ");
}

/** The visa part in one line, for its row while it is closed. */
export function visaSummary(text: VisaText) {
  const visa = writtenVisa(text);
  if (!visa) {
    return "";
  }
  const { checkedOn, documents, forTravellersWith, howLong, whereToApply } = visa;
  return [
    forTravellersWith,
    documents.length > 0 ? counted(documents.length, "document") : "",
    howLong,
    documents.length > 0 || howLong ? "" : whereToApply,
    checkedOn ? `Checked ${visaDay(checkedOn)}` : "Not checked yet",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Every word of it, to compare two versions. */
function allVisaWords(text: VisaText) {
  const visa = writtenVisa(text);
  return visa
    ? [
        visa.forTravellersWith,
        ...visa.documents,
        visa.howLong,
        visa.whereToApply,
        visa.checkedOn && `Checked ${visaDay(visa.checkedOn)}`,
      ]
        .filter(Boolean)
        .join("\n")
    : "";
}

/** One part in words, to show beside another person's version of it. */
export function partWords(text: GuideText, part: PartKey) {
  if (part === "title" || part === "intro") {
    return text[part].trim();
  }
  if (part === "matches") {
    return withAdded(text).join(", ");
  }
  if (part === "visa") {
    return allVisaWords(text.visa);
  }
  const section = text.sections.find(({ kind }) => kind === part);
  return section ? sectionSummary(section) : "";
}

/** What publishing changes for travellers, a line for each kind of change. */
export function publishChanges(published: GuideText, draft: GuideText) {
  const added: string[] = [];
  const changed: string[] = [];
  const gone: string[] = [];
  /** Travellers never see what the office suggests the page by. */
  const office: string[] = [];
  for (const part of differingParts(published, draft)) {
    if (part === "matches") {
      office.push(partName(draft, part));
    } else {
      const name = partName(draft, part);
      if (!partWords(published, part)) {
        added.push(name);
      } else if (partWords(draft, part)) {
        changed.push(name);
      } else {
        gone.push(name);
      }
    }
  }
  return { added, changed, gone, office };
}

/** "3 of 20 places. Chosen for 3 trips, one of them Shree Sadhana Mandal Yatra." */
export function matchesHelp(
  text: GuideText,
  { moreTrips, tripCount, trips }: TripFigures & { trips: readonly { clientName: string }[] }
) {
  const count = `${withAdded(text).length} of ${LIMITS.matches} places.`;
  const name = trips.at(0)?.clientName;
  if (tripCount === 0) {
    return `${count} No trip uses this page yet.`;
  }
  if (!name) {
    return `${count} Chosen for ${tripsLabel({ moreTrips, tripCount })}.`;
  }
  return tripCount === 1
    ? `${count} Chosen for one trip, ${name}.`
    : `${count} Chosen for ${tripsLabel({ moreTrips, tripCount })}, one of them ${name}.`;
}

export const charactersLabel = (text: string, limit: number) =>
  `${text.trim().length.toLocaleString("en-IN")} of ${limit.toLocaleString("en-IN")} characters`;
