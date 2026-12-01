import { yearsInBusiness } from "./yearsInBusiness.mjs";

export const PUBLIC_COMPANY_FACTS_VERSION = "2026-08-12";

export const PUBLIC_COMPANY_PROFILE = {
  brand: "Citius Holidays",
  positioning:
    "An Indian travel company for MICE, corporate, leisure, sports, visa, and pilgrimage programmes.",
  promise: "We Inspire to Travel",
} as const;

// `next.config.mjs` works the years out once per build and inlines the result, so the server
// render and the browser always agree; outside Next (tests, scripts) it is worked out directly.
const YEARS_IN_BUSINESS =
  Number(process.env.NEXT_PUBLIC_CITIUS_YEARS_IN_BUSINESS) || yearsInBusiness();

export const PUBLIC_COMPANY_STATS = [
  { label: "Years in Business", value: YEARS_IN_BUSINESS },
  { label: "Global Destinations", value: 105 },
  { label: "Corporate Partners", value: 76 },
  { label: "Travellers Served", value: 147_284 },
] as const;

export const PUBLIC_COMPANY_STRENGTHS = [
  "Custom Itineraries",
  "Regional Expertise",
  "Responsible Travel",
  "Detailed Planning",
  "Local Support Teams",
  "Global Supplier Network",
  "24/7 Assistance",
  "Corporate References",
  "End-to-End Coordination",
  "Dedicated Account Managers",
] as const;
