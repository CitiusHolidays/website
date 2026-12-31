import type { CollectionId } from "./collections";

/** What earns a badge: enough places in one collection, one whole circuit, or enough places. */
export type BadgeRule =
  | { collection: CollectionId; count: number; kind: "collection" }
  | { circuitId: string; kind: "circuit" }
  | { count: number; kind: "places" };

export interface SacredBadge {
  description: string;
  id: string;
  name: string;
  rule: BadgeRule;
}

export const BADGES: readonly SacredBadge[] = [
  {
    description: "Visit your first sacred place.",
    id: "first-stamp",
    name: "First Stamp",
    rule: { count: 1, kind: "places" },
  },
  {
    description: "Visit 25 sacred places.",
    id: "sacred-india-voyager",
    name: "Sacred India Voyager",
    rule: { count: 25, kind: "places" },
  },
  {
    description: "Visit 50 sacred places.",
    id: "sacred-india-trailblazer",
    name: "Sacred India Trailblazer",
    rule: { count: 50, kind: "places" },
  },
  {
    description: "Visit 100 sacred places.",
    id: "century-of-journeys",
    name: "Century of Journeys",
    rule: { count: 100, kind: "places" },
  },
  {
    description: "Complete the Kailash Mansarovar yatra.",
    id: "kailash-mansarovar-yatri",
    name: "Kailash Mansarovar Yatri",
    rule: { collection: "kailash", count: 1, kind: "collection" },
  },
  {
    description: "Visit all four dhams of India.",
    id: "char-dham-yatri",
    name: "Char Dham Yatri",
    rule: { collection: "char-dham", count: 4, kind: "collection" },
  },
  {
    description: "Visit six of the twelve Jyotirlingas.",
    id: "jyotirlinga-explorer",
    name: "Jyotirlinga Explorer",
    rule: { collection: "jyotirlinga", count: 6, kind: "collection" },
  },
  {
    description: "Visit all twelve Jyotirlingas.",
    id: "dwadash-jyotirlinga",
    name: "Dwadash Jyotirlinga",
    rule: { collection: "jyotirlinga", count: 12, kind: "collection" },
  },
  {
    description: "Visit all seven sacred cities.",
    id: "sapta-puri-explorer",
    name: "Sapta Puri Explorer",
    rule: { collection: "sapta-puri", count: 7, kind: "collection" },
  },
  {
    description: "Visit the four dhams of Uttarakhand.",
    id: "himalayan-dham",
    name: "Himalayan Dham",
    rule: { collection: "uttarakhand-char-dham", count: 4, kind: "collection" },
  },
  {
    description: "Visit five Shakti Peethas.",
    id: "shakti-trail-seeker",
    name: "Shakti Trail Seeker",
    rule: { collection: "shakti-peetha", count: 5, kind: "collection" },
  },
  {
    description: "Visit fifteen Shakti Peethas.",
    id: "shakti-trail-navigator",
    name: "Shakti Trail Navigator",
    rule: { collection: "shakti-peetha", count: 15, kind: "collection" },
  },
  {
    description: "Visit five Jain tirthas.",
    id: "jain-tirth-explorer",
    name: "Jain Tirth Explorer",
    rule: { collection: "jain", count: 5, kind: "collection" },
  },
  {
    description: "Visit fifteen Jain tirthas.",
    id: "jain-tirth-trailblazer",
    name: "Jain Tirth Trailblazer",
    rule: { collection: "jain", count: 15, kind: "collection" },
  },
  {
    description: "Visit all seven stops of the Madhya Pradesh Shiva Trail.",
    id: "mp-shiva-trail",
    name: "MP Shiva Trail",
    rule: { circuitId: "madhya-pradesh-shiva", kind: "circuit" },
  },
  {
    description: "Visit three places of ancestral remembrance.",
    id: "remembrance-trail",
    name: "Remembrance Trail",
    rule: { collection: "ancestral-rites", count: 3, kind: "collection" },
  },
  {
    description: "Visit ten South Indian temples.",
    id: "southern-temple-trail",
    name: "Southern Temple Trail",
    rule: { collection: "south", count: 10, kind: "collection" },
  },
  {
    description: "Visit all five element temples of Shiva.",
    id: "pancha-bhoota",
    name: "Pancha Bhoota",
    rule: { collection: "pancha-bhoota", count: 5, kind: "collection" },
  },
  {
    description: "Visit all six abodes of Murugan.",
    id: "arupadai-veedu",
    name: "Arupadai Veedu",
    rule: { collection: "arupadai-veedu", count: 6, kind: "collection" },
  },
];
