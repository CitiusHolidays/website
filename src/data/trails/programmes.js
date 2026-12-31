import { TRAILS } from "./catalog.js";

const METRES = /([\d,]+)\s*m\b/;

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

/** The highest height each day of the itinerary names, in metres. Null on days that name none. */
export function heightByDay(trail) {
  return trail.itinerary.map(({ altitude = "", day, title }) => {
    const metres = METRES.exec(altitude)?.[1];
    return { day, metres: metres ? Number(metres.replaceAll(",", "")) : null, title };
  });
}

/** The pilgrimage programmes on sale today, ready to stand side by side. */
export function programmesOnSale(trails = TRAILS) {
  return trails
    .filter((trail) => trail.status === "published")
    .map((trail) => ({
      facts: FACTS.map(({ label, read }) => ({ label, value: read(trail) || null })),
      heights: heightByDay(trail),
      href: `/pilgrimage/${trail.slug}`,
      isAerial: trail.layoutVariant === "aerial",
      slug: trail.slug,
      summary: trail.positioning,
      title: trail.title,
    }));
}
