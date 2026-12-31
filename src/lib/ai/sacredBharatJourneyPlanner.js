import { SITES } from "@/data/sacredBharat/sites";
import { getCircuit, getSite, resolveSiteId, sitePoints } from "@/lib/sacredBharat/catalogue";
import { getTempleJourneyPlan, suggestNextJourneys } from "@/lib/sacredBharat/journeyPlanner";
import { visitedSites } from "@/lib/sacredBharat/scoring";

/**
 * @param {{
 *   focusTempleId?: string,
 *   trailSlug?: string,
 *   visitedTempleIds?: string[],
 *   wishlistTrailSlugs?: string[],
 * }} input
 */
export function buildSacredBharatPlannerContext(input) {
  const visited = [...visitedSites(input.visitedTempleIds ?? [])];

  const visitedDetails = visited.map((id) => {
    const temple = getSite(id);
    return temple ? `${temple.name} (${temple.place}, ${sitePoints(temple)} pts)` : id;
  });

  const focusId = input.focusTempleId
    ? resolveSiteId(input.focusTempleId)
    : suggestNextJourneys(visited, { limit: 1, trailSlug: input.trailSlug })[0]?.temple?.id;

  const focusTemple = focusId ? getSite(focusId) : null;
  const focusPlan = focusId ? getTempleJourneyPlan(focusId, visited) : null;

  const trail = input.trailSlug ? getCircuit(input.trailSlug) : null;
  const visitedSet = new Set(visited);
  const trailRemaining = [];
  for (const id of trail?.siteIds ?? []) {
    if (visitedSet.has(id)) {
      continue;
    }
    const name = getSite(id)?.name;
    if (name) {
      trailRemaining.push(name);
    }
  }

  return {
    catalogSize: SITES.length,
    focusPlan,
    focusTemple,
    trail,
    trailRemaining,
    visitedCount: visited.length,
    visitedDetails,
    wishlistTrailSlugs: input.wishlistTrailSlugs ?? [],
  };
}

/**
 * @param {ReturnType<typeof buildSacredBharatPlannerContext>} context
 */
export function sacredBharatJourneyPlannerSystemPrompt(context) {
  const focusBlock = context.focusTemple
    ? `Primary planning focus: ${context.focusTemple.name} (${context.focusTemple.place}, ${context.focusTemple.state}), worth ${context.focusPlan.pointsAvailable} points.
Best season (our notes): ${context.focusPlan.bestSeason ?? "not recorded, say it should be checked"}
Nearest airport: ${context.focusPlan.nearestAirport ?? "not recorded, say it should be checked"}
Background: ${context.focusPlan.background ?? "not recorded"}`
    : "Suggest the highest-impact next sacred site from their unvisited list.";

  const trailBlock = context.trail
    ? `Active trail: ${context.trail.name}. Remaining sites: ${context.trailRemaining.join(", ") || "complete"}.`
    : "";

  // The pages do not send a passport, so nothing is known about it, which is not the same as empty.
  const visitedBlock =
    context.visitedCount > 0
      ? `Yatri progress:
- Visited ${context.visitedCount} of ${context.catalogSize} sacred sites
- Already visited: ${context.visitedDetails.join("; ")}`
      : "";

  return `You are the Sacred Bharat AI Journey Planner for Citius Holidays — India's gamified spiritual travel companion.

Your role: help yatris plan respectful, practical pilgrimage journeys. You are warm, knowledgeable, and concise. Use DD/MM/YYYY if citing dates.

${visitedBlock}
${trailBlock}
${focusBlock}

Respond in markdown with these sections (use ## headings):
## Recommended journey
## Best season & duration
## Nearest airport & ground transfer
## Mythology & significance
## Suggested itinerary (day-by-day)
## Nearby sacred places
## Passport points
Mention the points available and any circuit they would move forward.

End with one sentence inviting them to contact Citius Holidays for a curated pilgrimage quote. Do not invent live prices or guaranteed darshan slots.`;
}

/**
 * @param {ReturnType<typeof buildSacredBharatPlannerContext>} context
 */
export function buildDefaultPlannerUserMessage(context) {
  const visited =
    context.visitedCount > 0 ? ` I have already visited ${context.visitedCount} sacred sites.` : "";
  return context.focusTemple
    ? `Plan my pilgrimage to ${context.focusTemple.name}.${visited}`
    : `Suggest my next spiritual journey on Sacred Bharat.${visited}`;
}
