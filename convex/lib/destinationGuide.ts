import { ConvexError, type Infer, v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import {
  cleanVisa,
  type VisaWritten,
  visaForTravellers,
  visaForTravellersValidator,
  visaStoredValidator,
  visaWrittenValidator,
} from "./visaGuidance";

/** Destination information: a short intro, the visa part and optional sections, all written by staff. */

export const DESTINATION_SECTION_KINDS = [
  "gettingAround",
  "money",
  "food",
  "dressAndCustoms",
  "plugsAndPhone",
  "usefulWords",
  "emergencyNumbers",
  "places",
] as const;

const sectionValidator = v.object({
  body: v.string(),
  kind: v.union(...DESTINATION_SECTION_KINDS.map((kind) => v.literal(kind))),
  /** Places a traveller can open in their maps app. */
  places: v.optional(v.array(v.object({ mapQuery: v.string(), name: v.string() }))),
  /** Pairs: what to say and the local word for it, or a service and the number a phone can call. */
  rows: v.optional(v.array(v.object({ label: v.string(), value: v.string() }))),
  title: v.string(),
});

const contentFields = {
  intro: v.string(),
  /** Destination words this entry is for, besides its title: "srinagar", "gulmarg". */
  matches: v.array(v.string()),
  sections: v.array(sectionValidator),
  title: v.string(),
};

/** What an editor sends. Without `visa` it does not know that part, which then stays; null clears it. */
export const destinationGuideWrittenValidator = v.object({
  ...contentFields,
  visa: v.optional(v.union(visaWrittenValidator, v.null())),
});
/** What is kept. The visa part stands beside the sections, which installed apps read by their kind. */
export const destinationGuideContentValidator = v.object({
  ...contentFields,
  visa: v.optional(visaStoredValidator),
});
type Section = Infer<typeof sectionValidator>;
export type DestinationGuideContent = Infer<typeof destinationGuideWrittenValidator>;

export const destinationInfoValidator = v.object({
  intro: v.string(),
  sections: v.array(sectionValidator),
  title: v.string(),
  /** What Operations added for this trip alone. */
  tripNote: v.union(v.string(), v.null()),
  updatedAt: v.number(),
  /** Absent unless staff wrote it and put in the day they checked it. */
  visa: v.optional(visaForTravellersValidator),
});

const LIMITS = { body: 4000, intro: 600, name: 120, places: 30, rows: 30, words: 20 };
const KINDS_WITH_ROWS: ReadonlySet<Section["kind"]> = new Set(["usefulWords", "emergencyNumbers"]);
/** The app puts a call button on these, so only what a phone can dial. */
const PHONE_NUMBER = /^(?=(?:\D*\d){2})[\d +()-]+$/;
const WHITESPACE = /\s+/g;

function text(raw: string, limit: number, label: string) {
  const value = raw.trim();
  if (value.length > limit) {
    throw new ConvexError(`${label} is longer than ${limit} characters`);
  }
  return value;
}

/** A section's pairs, without blank ones. A half-filled pair is refused, not dropped. */
function cleanRows({ kind, rows = [] }: Section, heading: string) {
  if (rows.length > 0 && !KINDS_WITH_ROWS.has(kind)) {
    throw new ConvexError(`"${heading}" cannot hold pairs. Write its text instead`);
  }
  const written = rows.flatMap((row) => {
    const label = text(row.label, LIMITS.name, `A name in "${heading}"`);
    const value = text(row.value.replace(WHITESPACE, " "), LIMITS.name, `"${label}"`);
    if (!(label || value)) {
      return [];
    }
    if (!label) {
      throw new ConvexError(`"${value}" in "${heading}" needs a name beside it`);
    }
    if (!value) {
      throw new ConvexError(
        kind === "emergencyNumbers"
          ? `"${label}" in "${heading}" needs a phone number`
          : `"${label}" in "${heading}" needs the local word beside it`
      );
    }
    if (kind === "emergencyNumbers" && !PHONE_NUMBER.test(value)) {
      throw new ConvexError(
        `The number for "${label}" cannot be called. Use at least 2 digits, and only digits, spaces, +, - and ( )`
      );
    }
    return [{ label, value }];
  });
  if (written.length > LIMITS.rows) {
    throw new ConvexError(`"${heading}" holds up to ${LIMITS.rows} pairs`);
  }
  return written;
}

/** Trims, drops empty sections, places and pairs, and refuses a repeated section. */
export function cleanDestinationGuide(
  content: DestinationGuideContent
): Omit<DestinationGuideContent, "visa"> & { visa?: VisaWritten } {
  const title = text(content.title, LIMITS.name, "The destination's name");
  if (!title) {
    throw new ConvexError("Name the destination");
  }
  const kinds = new Set<string>();
  const sections = content.sections.flatMap((section) => {
    const heading = text(section.title, LIMITS.name, "A section's title");
    const body = text(section.body, LIMITS.body, `"${heading}"`);
    const places = (section.places ?? []).slice(0, LIMITS.places).flatMap((place) => {
      const name = text(place.name, LIMITS.name, "A place's name");
      return name
        ? [{ mapQuery: text(place.mapQuery, LIMITS.name, "A place on the map") || name, name }]
        : [];
    });
    const rows = cleanRows(section, heading);
    if (!body && places.length === 0 && rows.length === 0) {
      return [];
    }
    if (!heading) {
      throw new ConvexError("Give every section a title");
    }
    if (kinds.has(section.kind)) {
      throw new ConvexError(`"${heading}" is there twice`);
    }
    kinds.add(section.kind);
    return [
      {
        body,
        kind: section.kind,
        places: places.length > 0 ? places : undefined,
        rows: rows.length > 0 ? rows : undefined,
        title: heading,
      },
    ];
  });
  const matches = content.matches.map((word) => word.trim().toLowerCase()).filter(Boolean);
  return {
    intro: text(content.intro, LIMITS.intro, "The introduction"),
    matches: [...new Set(matches)].slice(0, LIMITS.words),
    sections,
    title,
    visa: cleanVisa(content.visa),
  };
}

const NON_WORD = /[^\p{L}\p{N}]+/gu;
const words = (value: string) => ` ${value.toLowerCase().replace(NON_WORD, " ").trim()} `;

/** Whether an entry is about a trip's destination: its name or a match word appears in it whole. */
export function guideMatches(content: DestinationGuideContent, destination: string | undefined) {
  const haystack = words(destination ?? "");
  return [content.title, ...content.matches].some((phrase) => {
    const needle = words(phrase);
    return needle.trim() !== "" && haystack.includes(needle);
  });
}

/** The published page of a trip's destination, or undefined: drafts never leave the CRM. */
export function publicDestinationInfo(
  guide: Doc<"destinationGuides"> | null,
  tripNote: string | undefined
): Infer<typeof destinationInfoValidator> | undefined {
  if (!guide?.published) {
    return;
  }
  const { intro, sections, title, visa } = guide.published;
  return {
    intro,
    sections,
    title,
    tripNote: tripNote?.trim() || null,
    updatedAt: guide.publishedAt ?? guide.updatedAt,
    visa: visaForTravellers(visa),
  };
}
