/** What a save returned. A clash with somebody else's save fails the test. */
export function saved<Answer extends object>(answer: Answer): Extract<Answer, { id: unknown }> {
  if (!("id" in answer)) {
    throw new Error("Somebody else saved this record first");
  }
  // SAFETY: only the clash answer has no id, and it was refused above.
  return answer as Extract<Answer, { id: unknown }>;
}
