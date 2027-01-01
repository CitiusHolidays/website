/**
 * Loads a part that the page can do without. When it does not come, as on a line that drops, `instead`
 * takes its place. A `dynamic` import that fails would otherwise replace the whole page, and a
 * half-filled form on it, with the failure page.
 */
export function loadOrElse<Part>(load: () => Promise<Part>, instead: Part): () => Promise<Part> {
  // Nobody has to hear of it: nothing that somebody came for is missing.
  return () => load().catch(() => instead);
}
