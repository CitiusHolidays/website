import { compareValues, type Value } from "convex/values";
import type { Doc } from "../../_generated/dataModel";

/**
 * The patch a sheet writes on a person, without its time when it changes nothing: uploading the same
 * sheet again is no change of them. The scan clean up waits 14 days after one (`lastTouched`).
 */
export function withoutIdleTime(
  before: { readonly [Field in keyof Doc<"travellers">]?: Value },
  patch: Partial<Doc<"travellers">>
): Partial<Doc<"travellers">> {
  const { updatedAt: _time, ...others } = patch;
  const saved = new Map<string, Value | undefined>(Object.entries(before));
  const isIdle = Object.entries(others).every(
    ([field, value]) => compareValues(value, saved.get(field)) === 0
  );
  return isIdle ? others : patch;
}
