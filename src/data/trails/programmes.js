import { TRAILS } from "./catalog.js";

/** What a reader compares, in the words the trail pages use. A fact a trail does not state is left out. */
const FACTS = [
  { label: "Length", read: (trail) => trail.quickFacts.duration },
  { label: "Route", read: (trail) => trail.quickFacts.route },
  { label: "Difficulty", read: (trail) => trail.quickFacts.difficulty },
  { label: "Highest point", read: (trail) => trail.quickFacts.maxAltitude },
  { label: "Group size", read: (trail) => trail.quickFacts.groupSize },
  { label: "Who can go", read: (trail) => trail.info?.eligibility?.[0] },
  {
    label: "Season",
    read: (trail) => [trail.quickFacts.bestTime, trail.season].filter(Boolean).join(", "),
  },
];

/** The pilgrimage programmes on sale today, ready to stand side by side. */
export function programmesOnSale(trails = TRAILS) {
  return trails
    .filter((trail) => trail.status === "published")
    .map((trail) => ({
      facts: FACTS.map(({ label, read }) => ({ label, value: read(trail) || null })),
      href: `/pilgrimage/${trail.slug}`,
      isAerial: trail.layoutVariant === "aerial",
      slug: trail.slug,
      title: trail.title,
    }));
}
