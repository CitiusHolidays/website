import { type SacredSite, SITES } from "@/data/sacredBharat/sites";
import { sitePoints } from "@/lib/sacredBharat/catalogue";
import { scorePassport } from "@/lib/sacredBharat/scoring";
import { passport } from "./passport";
import { BADGE_BY_ID, viewOf } from "./places";
import { say } from "./said";
import { counted, visitDate } from "./words";

/** What a player can do, with the words the game answers with. */

/** A second press this soon is the same press, and must not undo what the first one did. */
const SAME_PRESS_MS = 450;
let lastPress = { at: Number.NEGATIVE_INFINITY, button: "" };

function isSamePress(button: string) {
  const at = performance.now();
  const isSame = lastPress.button === button && at - lastPress.at < SAME_PRESS_MS;
  lastPress = { at, button };
  return isSame;
}

const scoreNow = () => scorePassport(passport.snapshot().visits.map(({ templeId }) => templeId));

export function markVisited(site: SacredSite) {
  if (isSamePress(`visit ${site.id}`)) {
    return;
  }
  const before = scoreNow();
  passport.mark(site.id);
  const after = scoreNow();
  const newBadge = after.badges.find(
    ({ earned, id }) => earned && !before.badges.some((badge) => badge.id === id && badge.earned)
  );
  const badgeName = newBadge && BADGE_BY_ID.get(newBadge.id)?.name;
  const newLevel = after.level.id === before.level.id ? null : `New level: ${after.level.name}`;
  say(
    `+${sitePoints(site)} points`,
    (badgeName ? `New badge: ${badgeName}` : newLevel) ?? `${site.name} is lit`
  );
}

export function undoVisit(site: SacredSite) {
  if (!isSamePress(`visit ${site.id}`)) {
    passport.unmark(site.id);
    say("Lamp out", `${site.name} is unlit again`);
  }
}

export function setWish(site: SacredSite, isWish: boolean) {
  if (!isSamePress(`wish ${site.id}`)) {
    passport.plan([{ itemId: site.id, itemType: "temple" }], isWish);
    say(isWish ? "On your trip list" : "Off your trip list", site.name);
  }
}

export function setVisitDate(site: SacredSite, date: string | null) {
  passport.mark(site.id, date);
  say(site.name, date ? `Visited ${visitDate(date)}` : "Date removed");
}

/** Puts the places that are still missing on the trip list. */
export function wishForAll(sites: readonly SacredSite[]) {
  const { visitedIds, wishIds } = viewOf(passport.snapshot());
  const missing = sites.filter(({ id }) => !(visitedIds.has(id) || wishIds.has(id)));
  passport.plan(
    missing.map(({ id }) => ({ itemId: id, itemType: "temple" })),
    true
  );
  say("On your trip list", counted(missing.length, "place added", "places added"));
}

export const wouldAdd = (
  sites: readonly SacredSite[],
  visitedIds: ReadonlySet<string>,
  wishIds: ReadonlySet<string>
) => sites.filter(({ id }) => !(visitedIds.has(id) || wishIds.has(id))).length;

export function forgetCircuit(id: string, name: string) {
  passport.plan([{ itemId: id, itemType: "trail" }], false);
  say("Off your trip list", name);
}

export async function startAgain() {
  if (await passport.clear()) {
    say("Your passport is empty", `${SITES.length} lamps to light`);
    return true;
  }
  return false;
}
