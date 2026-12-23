import type { ReactNode } from "react";
import { ShortText } from "@/components/portal/ShortText";
import {
  type ShortTextValue,
  shortDestination,
  shortPersonName,
  shortTravelDates,
} from "@/lib/portal/shortText";
import { Missing } from "./QueryCells";

/** A fact one size smaller than the client in a table row. A phone card has its own size. */
export const SMALL_CELL = "md:text-[length:var(--portal-meta-size)]";

/**
 * The client, on a second line when one is too short: the end of a name often tells two groups of one
 * company apart. It takes the room the other columns leave and is the first to give some up, so set
 * `width` to the least it may get and `maxWidth` to the most.
 */
export function clientCell(name: string | null | undefined) {
  if (!name) {
    return null;
  }
  return (
    <span className="md:grid md:grid-cols-[minmax(0,max-content)]">
      <span
        className="break-words md:line-clamp-2 md:whitespace-normal md:leading-[1.125rem]"
        title={name}
      >
        {name}
      </span>
    </span>
  );
}

/** Text that was not shortened goes to the table as text, which cuts a long one and gives it a title. */
function shortCell(value: ShortTextValue | null, missing: string): ReactNode {
  if (!value?.full) {
    return <Missing>{missing}</Missing>;
  }
  return value.short === value.full ? value.full : <ShortText {...value} />;
}

export function destinationCell(destination: string | null | undefined) {
  return shortCell(shortDestination(destination), "TBD");
}

export function personCell(name: string | null | undefined, missing: string) {
  return shortCell(shortPersonName(name), missing);
}

/** `today` is the viewer's date, YYYY-MM-DD. */
export function travelDatesCell(
  row: { travelEndDate?: string | null; travelStartDate?: string | null },
  today: string
) {
  return shortCell(shortTravelDates(row.travelStartDate, row.travelEndDate, today), "TBD");
}
