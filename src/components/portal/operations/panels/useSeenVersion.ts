import { useState } from "react";

/**
 * Which state of a row its person saw when they opened it, for a press that deletes the row: the server
 * refuses it when somebody changed the row since. `lookAgain` takes the next state that arrives for
 * seen: after such a refusal, and after a change of this person's own. An older server sends no
 * versions, and then none is sent back.
 */
export function useSeenVersion(live: string | undefined) {
  const [seen, setSeen] = useState(live);
  const [isLooking, setIsLooking] = useState(false);
  if (isLooking && live !== seen) {
    setSeen(live);
    setIsLooking(false);
  }
  return { lookAgain: () => setIsLooking(true), seen };
}
export type SeenVersion = ReturnType<typeof useSeenVersion>;

/** What a delete sends of it. */
export const versionSent = ({ seen }: Pick<SeenVersion, "seen">) =>
  seen ? { seenVersion: seen } : {};

/**
 * After a refused delete a form shows what is saved now. A field that was typed in stays, with what was
 * seen before it, so saving it still tells of a colleague's newer value.
 */
export function showSaved<Draft extends Record<string, string>>(
  draft: Draft,
  before: Draft,
  now: Draft
) {
  const untouched = Object.fromEntries(
    Object.entries(now).filter(([field]) => draft[field] === before[field])
  );
  return { before: { ...before, ...untouched }, draft: { ...draft, ...untouched } };
}
