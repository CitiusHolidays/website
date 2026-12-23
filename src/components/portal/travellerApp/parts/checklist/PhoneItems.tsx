// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { Checkbox } from "@/components/ui/application-checkbox";
import { itemLine, shortLine } from "./checklistWords";
import { forMany, isPast } from "./gridData";
import { type ItemCount, ItemProgress } from "./ItemProgress";
import { PhoneRowWaiting } from "./PhoneTravellers";
import { StateCell } from "./StateCell";
import type { Marks } from "./useMarks";
import type { Selection } from "./useSelection";
import type { Travellers } from "./useTravellers";

/** Each item and how far everyone is with it. Opening one lists the travellers. */
export function PhoneItems({
  items,
  onOpen,
  today,
}: {
  items: readonly ItemCount[];
  onOpen: (itemId: string) => void;
  today: string;
}) {
  return (
    <ul className="-mt-2.5 divide-y divide-brand-border">
      {items.map((item) => (
        <li key={item.id}>
          <button
            className="portal-press-row flex min-h-14 w-full items-center justify-between gap-4 py-2.5 text-left"
            onClick={() => onOpen(item.id)}
            type="button"
          >
            <span className="min-w-0 [overflow-wrap:anywhere]">
              <span className="block font-medium text-brand-dark text-sm">{item.title}</span>
              <span className="mt-0.5 block text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
                {shortLine(item)}
              </span>
            </span>
            <ItemProgress item={item} late={isPast(item, today)} />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** One item with everyone listed. An item Citius confirms can be ticked for many of them. */
export function PhoneItem({
  item,
  marks,
  selection,
  today,
  travellers,
}: {
  item: ItemCount;
  marks: Marks;
  selection: Selection;
  today: string;
  travellers: Travellers;
}) {
  const many = forMany(item);
  return (
    <>
      <div className="flex items-end justify-between gap-4 border-brand-border border-b pb-3">
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <h3 className="font-heading font-semibold text-base text-brand-dark">{item.title}</h3>
          <p className="mt-0.5 text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
            {itemLine(item)}
          </p>
        </div>
        <ItemProgress item={item} late={isPast(item, today)} />
      </div>
      {many && travellers.shown.length > 0 ? (
        <Checkbox
          checked={selection.allShown}
          className="flex min-h-11 w-full items-center gap-3 border-brand-border border-b text-brand-muted text-sm"
          indeterminate={selection.ids.length > 0 && !selection.allShown}
          onCheckedChange={selection.toggleShown}
        >
          Select everyone shown
        </Checkbox>
      ) : null}
      <ul className="divide-y divide-brand-border">
        {travellers.shown.map((id) => {
          const row = travellers.rows.get(id);
          const own = row && marks.stateOf(row, item.id);
          if (!(row && own)) {
            return travellers.loading ? <PhoneRowWaiting key={id} /> : null;
          }
          const name = (
            <span className="min-w-0 text-left [overflow-wrap:anywhere]">
              <span className="font-medium text-brand-dark text-sm">{row.fullName}</span>{" "}
              <span className="text-[length:var(--portal-meta-size)] text-brand-muted">
                {row.groupCode}
              </span>
            </span>
          );
          return (
            <li className="flex min-h-13 items-center justify-between gap-3" key={id}>
              {many ? (
                <Checkbox
                  aria-label={`Select ${row.fullName}`}
                  checked={selection.has(id)}
                  className="flex min-h-13 min-w-0 flex-1 items-center gap-3"
                  onCheckedChange={() => selection.toggle(id)}
                >
                  {name}
                </Checkbox>
              ) : (
                name
              )}
              <StateCell
                fullName={row.fullName}
                item={item}
                onChoose={(state) => marks.mark(item, state, id)}
                saving={own.saving}
                state={own.state}
                today={today}
                updatedAt={own.updatedAt}
              />
            </li>
          );
        })}
      </ul>
    </>
  );
}
