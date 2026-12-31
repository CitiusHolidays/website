export function isStandalonePublicRoute(pathname) {
  const [path] = pathname.split("?");
  return path === "/photo-booth" || path === "/photo-booth/";
}

/** The sacred places passport has its own controls where the chat button floats, on every screen size. */
export function hasConcierge(pathname) {
  return !(isStandalonePublicRoute(pathname) || `${pathname}/`.startsWith("/sacred-bharat/"));
}
