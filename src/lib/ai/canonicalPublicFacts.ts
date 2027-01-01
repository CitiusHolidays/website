import {
  PUBLIC_COMPANY_FACTS_VERSION,
  PUBLIC_COMPANY_PROFILE,
  PUBLIC_COMPANY_STATS,
  PUBLIC_COMPANY_STRENGTHS,
} from "@/data/publicCompanyFacts";
import { getPublicOffices } from "@/data/publicContacts";
import { PUBLIC_DESTINATIONS, PUBLIC_DESTINATIONS_VERSION } from "@/data/publicDestinations";
import { PUBLIC_SERVICES, PUBLIC_SERVICES_VERSION } from "@/data/publicServices";
import { getTrailBySlug } from "@/data/trails";
import { isJsonObject, type JsonObject, type JsonValue } from "@/lib/jsonValue";
import { isRuntimeString } from "../runtimeValues";

export const CANONICAL_PUBLIC_FACTS_VERSION = "2026-08-12";
const PILGRIMAGE_FACTS_VERSION = "2026-12-31";

export interface CanonicalPublicSource {
  id: string;
  version: string;
}

const LEAD_FIELDS = [
  "destination or region",
  "travel month or fixed dates",
  "number of travelers",
  "departure city",
  "travel purpose",
  "budget band, if available",
  "hotel category or comfort level",
  "visa needs for international travel",
  "event agenda, branding, and delegate profile for MICE groups",
] as const;

const COMPANY_SOURCE = {
  id: "src/data/publicCompanyFacts.ts",
  version: PUBLIC_COMPANY_FACTS_VERSION,
} as const;
const CONTACT_SOURCE = {
  id: "src/data/publicContacts.ts",
  version: CANONICAL_PUBLIC_FACTS_VERSION,
} as const;
const DESTINATION_SOURCE = {
  id: "src/data/publicDestinations.ts",
  version: PUBLIC_DESTINATIONS_VERSION,
} as const;
const SERVICE_SOURCE = {
  id: "src/data/publicServices.ts",
  version: PUBLIC_SERVICES_VERSION,
} as const;

const BOUNDARY_RULES = [
  {
    kind: "refusal",
    pattern:
      /\b(passport|payment secret|customer record|traveller record|staff record|finance record)\b/i,
    response:
      "I can only use approved public Citius information here. I cannot retrieve customer, traveller, staff, passport, payment, or finance records.",
    topic: "restricted-records",
  },
  {
    kind: "team-confirmation",
    pattern: /\b(visa approval|immigration|legal advice|legal ruling)\b/i,
    response:
      "Visa approval, immigration requirements, and legal guidance must be confirmed with the relevant authority and the Citius team.",
    topic: "visa-legal",
  },
  {
    kind: "team-confirmation",
    pattern: /\b(medical advice|fit to travel|health clearance)\b/i,
    response:
      "Medical suitability and health clearance require a qualified clinician; the Citius team can confirm only programme logistics.",
    topic: "medical",
  },
  {
    kind: "team-confirmation",
    pattern: /\b(price|quote|cost|availability|available|book now|guarantee)\b/i,
    response:
      "Live prices, quotes, booking availability, and guarantees must be confirmed by the Citius team.",
    topic: "live-commercial",
  },
  {
    kind: "team-confirmation",
    pattern: /\b(refund|payment status|payment dispute)\b/i,
    response:
      "Payment status, refund decisions, and disputes must be reviewed by the Citius team against the applicable booking record and policy.",
    topic: "payment-refund",
  },
] as const;

export function checkCanonicalPublicBoundary(question: string) {
  const matchedRule = BOUNDARY_RULES.find((rule) => rule.pattern.test(question));
  if (matchedRule) {
    return {
      kind: matchedRule.kind,
      response: matchedRule.response,
      source: {
        id: "src/lib/ai/canonicalPublicFacts.ts#boundary-policy",
        version: CANONICAL_PUBLIC_FACTS_VERSION,
      },
      topic: matchedRule.topic,
    };
  }
  return {
    kind: "public-facts-only",
    response:
      "Answer only from the published facts. If the requested fact is absent or conflicting, ask the Citius team to confirm it.",
    source: {
      id: "src/lib/ai/canonicalPublicFacts.ts#boundary-policy",
      version: CANONICAL_PUBLIC_FACTS_VERSION,
    },
    topic: "public-facts",
  };
}

const PILGRIMAGE_PROGRAMMES = [
  { slug: "kailash-mansarovar-14day", type: "overland" },
  { slug: "kailash-aerial-3day", type: "aerial" },
] as const;

function requireRecord(value: JsonValue, source: string): JsonObject {
  if (!isJsonObject(value)) {
    throw new Error(`Canonical public fact is malformed: ${source}`);
  }
  return value;
}

function requireString(record: JsonObject, key: string, source: string): string {
  const value = record[key];
  if (!(isRuntimeString(value) && value.trim())) {
    throw new Error(`Canonical public fact is malformed: ${source}.${key}`);
  }
  return value;
}

function requireStrings(record: JsonObject, key: string, source: string): readonly string[] {
  const value = record[key];
  if (!(Array.isArray(value) && value.length > 0 && value.every(isRuntimeString))) {
    throw new Error(`Canonical public fact is malformed: ${source}.${key}`);
  }
  return value;
}

/** What a traveller pays for alone if something goes wrong. */
const RISK_EXCLUSION_PATTERN = /insurance|medical|evacuation/i;

function adaptPilgrimageProgramme(slug: string) {
  const sourceId = `src/data/trails/catalog.js#${slug}`;
  const programme = getTrailBySlug(slug);
  const trail = requireRecord(programme, sourceId);
  const quickFacts = requireRecord(trail.quickFacts, `${sourceId}.quickFacts`);
  const info = requireRecord(trail.info, `${sourceId}.info`);
  const details = requireRecord(trail.details, `${sourceId}.details`);
  return {
    bestTime: requireString(quickFacts, "bestTime", `${sourceId}.quickFacts`),
    departures: programme?.departures?.batches.flatMap(({ dates }) => dates) ?? [],
    difficulty: requireString(quickFacts, "difficulty", `${sourceId}.quickFacts`),
    duration: requireString(quickFacts, "duration", `${sourceId}.quickFacts`),
    groupSize: requireString(quickFacts, "groupSize", `${sourceId}.quickFacts`),
    health: requireStrings(info, "medicalRequirements", `${sourceId}.info`),
    included: requireStrings(details, "inclusions", `${sourceId}.details`),
    maxAltitude: requireString(quickFacts, "maxAltitude", `${sourceId}.quickFacts`),
    notIncluded: requireStrings(details, "exclusions", `${sourceId}.details`).filter((line) =>
      RISK_EXCLUSION_PATTERN.test(line)
    ),
    packing: requireStrings(info, "whatToPack", `${sourceId}.info`),
    route: requireString(quickFacts, "route", `${sourceId}.quickFacts`),
    summary: requireString(trail, "subtitle", sourceId),
    title: requireString(trail, "title", sourceId),
    whoCanGo: requireStrings(info, "eligibility", `${sourceId}.info`),
  };
}

export type PublicFactSectionId =
  | "company"
  | "destinations"
  | "offices"
  | "pilgrimages"
  | "services";

export interface PublicFactSection {
  id: PublicFactSectionId;
  lines: readonly string[];
  sources: readonly CanonicalPublicSource[];
  title: string;
}

function companySection(): PublicFactSection {
  const { brand, positioning, promise } = PUBLIC_COMPANY_PROFILE;
  return {
    id: "company",
    lines: [
      `${brand}: ${positioning} Promise: "${promise}".`,
      ...PUBLIC_COMPANY_STATS.map(({ label, value }) => `${label}: ${value}`),
      `Strengths: ${PUBLIC_COMPANY_STRENGTHS.join(", ")}`,
    ],
    sources: [COMPANY_SOURCE],
    title: "The company",
  };
}

function servicesSection(): PublicFactSection {
  return {
    id: "services",
    lines: PUBLIC_SERVICES.map(
      ({ category, description, talkingPoints, title, usefulFor }) =>
        `${title} (${category}): ${description} Covers ${talkingPoints.join(", ")}. Good for ${usefulFor.join(", ")}.`
    ),
    sources: [SERVICE_SOURCE],
    title: "Services",
  };
}

function destinationsSection(): PublicFactSection {
  return {
    id: "destinations",
    lines: PUBLIC_DESTINATIONS.map(
      ({ description, name, region }) => `${name} (${region}): ${description}`
    ),
    sources: [DESTINATION_SOURCE],
    title: "Featured destinations",
  };
}

function pilgrimagesSection(): PublicFactSection {
  return {
    id: "pilgrimages",
    lines: [
      ...PILGRIMAGE_PROGRAMMES.flatMap(({ slug, type }) => {
        const programme = adaptPilgrimageProgramme(slug);
        return [
          `${programme.title} (${type}): ${programme.summary}. Duration ${programme.duration}. Group size ${programme.groupSize}. Route ${programme.route}. Season ${programme.bestTime}. Difficulty ${programme.difficulty}. Highest point ${programme.maxAltitude}. Departures: ${programme.departures.join("; ")}.`,
          `For the ${type} programme, who can go: ${programme.whoCanGo.join("; ")}.`,
          `For the ${type} programme, health: ${programme.health.join("; ")}.`,
          `For the ${type} programme, included: ${programme.included.join("; ")}.`,
          `For the ${type} programme, not included: ${programme.notIncluded.join("; ")}.`,
          `For the ${type} programme, packing: ${programme.packing.join("; ")}.`,
        ];
      }),
      "The programmes run in the months given, and the coming dates are TBD: say so, and never name a year or a date. Dates, permits, aviation feasibility, health readiness, and final inclusions must be confirmed by the Citius team.",
    ],
    sources: PILGRIMAGE_PROGRAMMES.map(({ slug }) => ({
      id: `src/data/trails/catalog.js#${slug}`,
      version: PILGRIMAGE_FACTS_VERSION,
    })),
    title: "Published pilgrimage programmes",
  };
}

/** Each office as a visitor reads it: the city, the phone number, the address. */
export function publicOfficeLines(cities: ReadonlySet<string> = new Set()): readonly string[] {
  const offices = getPublicOffices("contact");
  const chosen = offices.filter((office) => cities.has(office.city));
  return (chosen.length > 0 ? chosen : offices).map(
    (office) => `${office.city}: ${office.displayPhone}, ${office.address.contact}`
  );
}

function officesSection(): PublicFactSection {
  return {
    id: "offices",
    lines: [
      ...publicOfficeLines(),
      "For a proposal or a booking, visitors share details on the Contact page, press Ask Citius to contact me in this chat, or call the nearest office.",
      `What the team needs: ${LEAD_FIELDS.join("; ")}.`,
    ],
    sources: [CONTACT_SOURCE],
    title: "Offices and what the team needs",
  };
}

/** Every public fact the Concierge may state, read from the modules the public pages read. */
export const PUBLIC_FACT_SECTIONS: readonly PublicFactSection[] = [
  companySection(),
  servicesSection(),
  destinationsSection(),
  pilgrimagesSection(),
  officesSection(),
];

export function publicFactSheet(): string {
  return PUBLIC_FACT_SECTIONS.map(
    ({ lines, title }) => `## ${title}\n${lines.map((line) => `- ${line}`).join("\n")}`
  ).join("\n\n");
}
