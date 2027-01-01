import type { OperationalControlKey } from "./operationalControls";

/**
 * Live Feature Controls that must not be on without others (owner, 31 December 2026). Trip passports
 * keep pictures of passports, so they never run without what deletes them again: after 90 days in the
 * CRM, and in Google Drive.
 */
const KEPT_TOGETHER = [
  {
    key: "files.trip_passports",
    needs: ["jobs.purge_passport_scans", "jobs.maintain_google_drive"],
    words:
      "Trip passports need Passport scan retention and Google Drive cleanup, which delete the passports 90 days after the trip. Switch those two on first, or switch Trip passports off first.",
  },
] as const satisfies readonly {
  key: OperationalControlKey;
  needs: readonly OperationalControlKey[];
  words: string;
}[];

/** The controls whose state has to be known to answer for a change of these keys. */
export function controlsToLookAt(changed: readonly string[]): OperationalControlKey[] {
  const keys = new Set(changed);
  return KEPT_TOGETHER.flatMap(({ key, needs }) => {
    const all: OperationalControlKey[] = [key, ...needs];
    return all.some((one) => keys.has(one)) ? all : [];
  });
}

/** Why these controls may not stand like this, in words for the Admin, or null when they may. */
export function keptTogetherProblem(isOn: (key: OperationalControlKey) => boolean): string | null {
  const broken = KEPT_TOGETHER.find(({ key, needs }) => isOn(key) && !needs.every(isOn));
  return broken?.words ?? null;
}
