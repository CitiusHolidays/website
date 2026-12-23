// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { ChevronRight } from "lucide-react";
import { useId, useState } from "react";
import { itemLine } from "./checklistWords";
import { inSentence, stateWords, type TravellerId, type TravellerRow } from "./gridData";
import type { ItemCount } from "./ItemProgress";
import { StateCell } from "./StateCell";
import type { Marks } from "./useMarks";
import type { Travellers } from "./useTravellers";

const META = "text-[length:var(--portal-meta-size)]";

/** "Late: photo ID, briefing" and "To do: packing". Nothing to do is said too. */
function Standing({
  items,
  marks,
  row,
  today,
}: {
  items: readonly ItemCount[];
  marks: Marks;
  row: TravellerRow;
  today: string;
}) {
  const todo = items.filter((item) => marks.stateOf(row, item.id)?.state === "todo");
  const names = (wanted: boolean) =>
    todo
      .filter((item) => (stateWords(item, "todo", today) === "Late") === wanted)
      .map(({ title }) => inSentence(title))
      .join(", ");
  const late = names(true);
  const other = names(false);
  return (
    <>
      {late ? (
        <span className={`flex gap-2 font-medium text-portal-attention ${META}`}>
          <span
            aria-hidden
            className="mt-[0.55em] size-1.5 shrink-0 rounded-full bg-portal-attention-mark"
          />
          Late: {late}
        </span>
      ) : null}
      {other || !late ? (
        <span className={`block text-brand-muted ${META}`}>
          {other ? `To do: ${other}` : "Nothing left to do"}
        </span>
      ) : null}
    </>
  );
}

function Traveller({
  items,
  marks,
  onOpen,
  open,
  row,
  today,
}: {
  items: readonly ItemCount[];
  marks: Marks;
  onOpen: () => void;
  open: boolean;
  row: TravellerRow;
  today: string;
}) {
  const id = useId();
  return (
    <li>
      <button
        aria-controls={open ? id : undefined}
        aria-expanded={open}
        className="portal-press-row flex w-full items-center justify-between gap-3 py-2.5 text-left"
        onClick={onOpen}
        type="button"
      >
        <span className="grid min-w-0 [overflow-wrap:anywhere]">
          <span className="font-medium text-brand-dark text-sm">
            {row.fullName}{" "}
            <span className={`font-normal text-brand-muted ${META}`}>{row.groupCode}</span>
          </span>
          <Standing items={items} marks={marks} row={row} today={today} />
        </span>
        <ChevronRight
          aria-hidden
          className={`shrink-0 text-brand-dark transition-transform duration-150 ease-[var(--portal-ease-out)] motion-reduce:transition-none ${open ? "rotate-90" : ""}`}
          size={16}
        />
      </button>
      {open ? (
        <ul className="mb-3 divide-y divide-brand-border rounded-xl bg-brand-light px-3.5" id={id}>
          {items.map((item) => {
            const own = marks.stateOf(row, item.id);
            return own ? (
              <li className="flex min-h-14 items-center justify-between gap-3 py-1.5" key={item.id}>
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  <span className="block font-medium text-brand-dark text-sm">{item.title}</span>
                  <span className={`block text-brand-muted tabular-nums ${META}`}>
                    {itemLine(item)}
                  </span>
                </span>
                <StateCell
                  fullName={row.fullName}
                  item={item}
                  onChoose={(state) => marks.mark(item, state, row.travellerId)}
                  saving={own.saving}
                  state={own.state}
                  today={today}
                  updatedAt={own.updatedAt}
                />
              </li>
            ) : null;
          })}
        </ul>
      ) : null}
    </li>
  );
}

export function PhoneRowWaiting() {
  return (
    <li aria-busy="true" className="py-3.5">
      <span className="block h-4 w-2/5 rounded bg-brand-dark/5" />
      <span className="mt-2 block h-3.5 w-3/5 rounded bg-brand-dark/5" />
    </li>
  );
}

/** On a phone each traveller is a row that opens to all their items. One is open at a time. */
export function PhoneTravellers({
  items,
  marks,
  today,
  travellers,
}: {
  items: readonly ItemCount[];
  marks: Marks;
  today: string;
  travellers: Travellers;
}) {
  const [openId, setOpenId] = useState<TravellerId | null>(null);
  return (
    <ul className="-mt-2.5 divide-y divide-brand-border">
      {travellers.shown.map((id) => {
        const row = travellers.rows.get(id);
        if (!row) {
          return travellers.loading ? <PhoneRowWaiting key={id} /> : null;
        }
        return (
          <Traveller
            items={items}
            key={id}
            marks={marks}
            onOpen={() => setOpenId(openId === id ? null : id)}
            open={openId === id}
            row={row}
            today={today}
          />
        );
      })}
    </ul>
  );
}
