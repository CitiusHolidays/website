type WindowWithNavigation = Window & {
  navigation?: {
    currentEntry?: { index?: number; key?: string } | null;
    entries?: () => readonly { url?: string | null }[];
  };
};

/**
 * The browser's stable key for the current history entry. Going Back or Forward lands on a key that
 * was seen before; replacing the URL (filters, tabs) keeps it. `popstate` cannot tell a page this in
 * time: the router's own listener runs first and may render the page at once. Null where the
 * browser has no Navigation API.
 */
export function getHistoryEntryKey(): string | null {
  // SAFETY: the Navigation API is optional, so every field is read as possibly absent.
  return (window as WindowWithNavigation).navigation?.currentEntry?.key ?? null;
}

/**
 * How far back the last visit to `pathname` is, as a negative step for `history.go`, so a page can
 * return to a list with its filters and place. Null when this tab has not been there.
 */
export function stepsBackTo(pathname: string): number | null {
  // SAFETY: as above, every field is read as possibly absent.
  const { navigation } = window as WindowWithNavigation;
  const here = navigation?.currentEntry?.index ?? 0;
  const earlier = navigation?.entries?.().slice(0, here) ?? [];
  const last = earlier
    .map(({ url }) => (url ? new URL(url, window.location.href).pathname : ""))
    .lastIndexOf(pathname);
  return last < 0 ? null : last - here;
}
