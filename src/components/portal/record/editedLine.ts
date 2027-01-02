import { formatDisplayDate } from "@/lib/formatDate";

/** When a record was last edited, and by whom where its row says so. Nothing where it does not. */
export function editedLine(at: null | number | string | undefined, by?: null | string) {
  if (!at) {
    return null;
  }
  return `Edited ${formatDisplayDate(at)}${by ? ` by ${by}` : ""}`;
}
