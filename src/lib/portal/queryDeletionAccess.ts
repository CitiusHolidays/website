/** The roles the server deletes a query for: `handleQueryRemove`. */
const DELETERS = ["Admin", "Directors", "Director Cement"];

export function canDeleteQuery(access?: { roles?: string[] } | null) {
  return (access?.roles ?? []).some((role) => DELETERS.includes(role));
}
