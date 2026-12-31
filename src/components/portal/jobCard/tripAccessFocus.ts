import type { TripAccessRead } from "./useTripAccess";

/** Every button on screen that takes a trip away or gives it back, by what it changes. */
const accessIds = ({ open, taken }: TripAccessRead) =>
  new Set<string>([...open.map(({ tripId }) => tripId), ...taken.map(({ holdId }) => holdId)]);

/** The button of the row that a change made: "Give back" after taking away, and the other way round. */
export function newAccessButton(before: TripAccessRead, now: TripAccessRead) {
  const known = accessIds(before);
  const made = [...accessIds(now)].find((id) => !known.has(id));
  const buttons = document.querySelectorAll<HTMLElement>("[data-trip-access]");
  return [...buttons].find(({ dataset }) => dataset.tripAccess === made) ?? null;
}
