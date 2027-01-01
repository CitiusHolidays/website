/**
 * The only texts that JavaScript reads the same on every clock: a day alone, and one that ends in a zone. An offset
 * counts only after a time of day, because the end of "31-Jan-2026" looks like one. Every other text is taken for a
 * local time. clock-watch.test.ts asks two clocks about each form.
 */
const DAY_ALONE = /^(?:\d{4}|[+-]\d{6})(?:-\d\d){0,2}$/;
const ENDS_IN_ZONE_NAME = /[\d\s](?:Z|GMT|UTC?|[ECMP][SD]T)$/i;
const ENDS_IN_OFFSET =
  /[T\s]\d\d?:\d\d(?::\d\d(?:\.\d+)?)?\s*(?:GMT|UTC)?[+-]\d\d:?\d\d(?:\s*\([^()]*\))?$/i;

export function readsTheSameEverywhere(text: string) {
  return [DAY_ALONE, ENDS_IN_ZONE_NAME, ENDS_IN_OFFSET].some((form) => form.test(text));
}
