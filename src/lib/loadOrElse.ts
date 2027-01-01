/**
 * Loads a part that the page can do without. When it does not come, as on a line that drops, `instead`
 * takes its place. A `dynamic` import that fails would otherwise replace the whole page, and a
 * half-filled form on it, with the failure page. The visitor is not told, because nothing they came for
 * is missing. `what` names the part in the browser's console.
 */
export function loadOrElse<Part>(
  what: string,
  load: () => Promise<Part>,
  instead: Part
): () => Promise<Part> {
  return () =>
    load().catch((error) => {
      console.error(`Did not load: ${what}.`, error);
      return instead;
    });
}
