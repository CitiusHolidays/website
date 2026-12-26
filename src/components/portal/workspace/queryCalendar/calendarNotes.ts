import { formatDisplayDate } from "@/lib/formatDate";

export interface CalendarNote {
  /** Something staff can act on, as against plain information. */
  attention?: boolean;
  text: string;
}

function createdNote(from: string | null | undefined, to: string | null | undefined) {
  const range = [from && `from ${formatDisplayDate(from)}`, to && `to ${formatDisplayDate(to)}`]
    .filter(Boolean)
    .join(" ");
  return `Only queries created ${range} are included. The calendar itself is by travel date.`;
}

/** Everything the month cannot say with its bars. "No trips" is only said once that is known. */
export function calendarNotes({
  created,
  filtersActive,
  label,
  month,
  undated,
}: {
  created: { from?: string | null; to?: string | null };
  filtersActive: boolean;
  label: string;
  /** Undefined while the month loads. */
  month: { moreExist: boolean; trips: number; unreadable: number } | undefined;
  undated: { count: number; moreExist: boolean } | undefined;
}): CalendarNote[] {
  const notes: CalendarNote[] = [];
  if (month?.trips === 0 && !month.moreExist) {
    notes.push({
      text: filtersActive ? `No trips in ${label} match these filters.` : `No trips in ${label}.`,
    });
  }
  if (month?.moreExist) {
    notes.push({ attention: true, text: "Not every trip is shown. Narrow the filters." });
  }
  if (month?.unreadable) {
    notes.push({
      attention: true,
      text:
        month.unreadable === 1
          ? "1 query has a date that cannot be read."
          : `${month.unreadable} queries have a date that cannot be read.`,
    });
  }
  if (undated && (undated.count > 0 || undated.moreExist)) {
    const count = undated.moreExist ? `At least ${undated.count}` : String(undated.count);
    const verb = count === "1" ? "query has" : "queries have";
    notes.push({ text: `${count} ${verb} no travel date.` });
  }
  if (created.from || created.to) {
    notes.push({ text: createdNote(created.from, created.to) });
  }
  return notes;
}
