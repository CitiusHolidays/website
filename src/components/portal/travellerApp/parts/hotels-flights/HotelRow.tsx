"use client";

import type { RefObject } from "react";
import type { TripGroup } from "../contacts/PhoneGroup";
import { RowForm } from "../contacts/RowForm";
import { useRowEdit } from "../contacts/useRowEdit";
import { type Hotel, hotelFields, hotelProblems, hotelValues } from "./hotelFields";
import { stayLine } from "./tripWords";
import type { HotelDesk } from "./useHotelDesk";

const META = "text-[length:var(--portal-meta-size)]";

/** What the traveller's hotel card is still without, for example "No address, phone or note yet". */
function missing({ address, mapPlace, phone, travellerNote }: Hotel) {
  const words = [
    address ? "" : "address",
    phone ? "" : "phone number",
    mapPlace ? "" : "place on the map",
    travellerNote ? "" : "note",
  ].filter(Boolean);
  const last = words.pop();
  if (!last) {
    return "";
  }
  return `No ${words.length > 0 ? `${words.join(", ")} or ` : ""}${last} for travellers yet`;
}

/** One hotel of the trip, edited in place with the fields travellers read. */
export function HotelRow({
  desk,
  gone,
  groups,
  hotel,
  listRef,
}: {
  desk: HotelDesk;
  /** It is no longer on the Job Card; only a form still open in it is kept. */
  gone: boolean;
  groups: readonly TripGroup[];
  hotel: Hotel;
  /** Takes the focus when the row is gone. */
  listRef: RefObject<HTMLElement | null>;
}) {
  const values = hotelValues(hotel);
  const { formRef, noticeRef, triggerRef, ...edit } = useRowEdit({
    gone,
    listRef,
    save: (patch, opened) =>
      gone ? desk.add({ ...values, ...patch }, hotel) : desk.change(hotel.id, patch, opened),
    values,
  });
  if (edit.editing) {
    return (
      <li>
        <RowForm
          edit={edit}
          fields={hotelFields(groups)}
          formRef={formRef}
          goneTitle={gone ? "This hotel is no longer on the Job Card" : undefined}
          label={`Edit ${hotel.name}`}
          noticeRef={noticeRef}
          problems={hotelProblems}
        />
      </li>
    );
  }
  if (gone) {
    return null;
  }
  const group = groups.find(({ id }) => id === hotel.travelBatchId);
  const without = missing(hotel);
  return (
    <li className="flex min-h-14 items-center gap-x-4 py-2.5">
      <div className="min-w-0 flex-1 break-words">
        <p className="font-medium text-brand-dark text-sm">{hotel.name}</p>
        <p className={`mt-0.5 text-brand-muted tabular-nums ${META}`}>
          {stayLine(hotel)}
          {group ? ` · Only ${group.code}` : ""}
        </p>
        {hotel.travellerNote ? (
          <p className="mt-1.5 max-w-prose whitespace-pre-line text-pretty text-brand-dark text-sm">
            {hotel.travellerNote}
          </p>
        ) : null}
        {without ? <p className={`mt-1 text-brand-muted ${META}`}>{without}</p> : null}
      </div>
      <button
        aria-label={`Edit ${hotel.name}`}
        className="portal-quiet-btn mr-0 shrink-0 self-start text-sm!"
        onClick={edit.begin}
        ref={triggerRef}
        type="button"
      >
        Edit
      </button>
    </li>
  );
}
