// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { type FocusEvent, type KeyboardEvent, memo, type ReactNode } from "react";
import { SelectableDataTableFrame } from "@/components/portal/SelectableDataTableFrame";
import { Checkbox } from "@/components/ui/application-checkbox";
import { desktopPinnedColumnClass } from "@/lib/portal/portalDataGrid";
import { doneOf, figure, shortLine } from "./checklistWords";
import { isPast, type State, type TravellerId, type TravellerRow } from "./gridData";
import { type ItemCount, ProgressBar } from "./ItemProgress";
import { StateCell } from "./StateCell";
import type { Marks } from "./useMarks";
import type { Selection } from "./useSelection";
import type { Travellers } from "./useTravellers";

const TABLE = "portal-record-table min-w-full border-separate border-spacing-0";
/** The part has no panel of its own: its table lies on the page, under a head that stays from 1024px. */
const TABLE_BOX =
  "lg:[--portal-table-chrome:calc(var(--portal-chrome-height)+3.75rem)] [&_[data-slot=pinned-column-names]>div>div]:rounded-none [&_[data-slot=pinned-column-names]>div>div]:border-x-0 [&_[data-slot=pinned-column-names]>div>div]:border-t-0 [&_section]:rounded-none [&_section]:border-x-0 [&_section]:border-t-0";
const HEAD =
  "whitespace-nowrap border-brand-border border-b px-3 pt-1 pb-3 text-left align-bottom font-medium text-[length:var(--portal-meta-size)] text-brand-muted";
const CELL =
  "h-12 border-brand-border border-b px-3 py-[3px] text-left text-brand-dark text-sm group-last/row:border-b-0";
const TICK_HEAD = "w-11 border-brand-border border-b pb-1 pl-1.5 align-bottom";
/** Not wider than a tablet can spare: the items scroll beside it. */
const NAME = `${desktopPinnedColumnClass("identity", "cell")} min-w-44! max-w-64 [overflow-wrap:anywhere]`;

/** How far each arrow key goes: rows, then cells. */
const STEPS = new Map<string, readonly [down: number, across: number]>([
  ["ArrowDown", [1, 0]],
  ["ArrowLeft", [0, -1]],
  ["ArrowRight", [0, 1]],
  ["ArrowUp", [-1, 0]],
]);

const cellsOf = (row: Element | undefined) =>
  row ? [...row.querySelectorAll<HTMLElement>("[data-state-cell]")] : [];

/** The arrow keys go from cell to cell, as in a sheet. Tab still goes through them in order. */
function moveAmongCells(event: KeyboardEvent<HTMLElement>) {
  const step = STEPS.get(event.key);
  const cell =
    event.target instanceof HTMLElement
      ? event.target.closest<HTMLElement>("[data-state-cell]")
      : null;
  const row = cell?.closest("tr");
  if (!(step && cell && row) || cell.getAttribute("aria-expanded") === "true") {
    return;
  }
  const rows = [...(row.parentElement?.children ?? [])];
  const [down, across] = step;
  const next = cellsOf(rows[rows.indexOf(row) + down])[cellsOf(row).indexOf(cell) + across];
  event.preventDefault();
  event.stopPropagation();
  next?.focus();
}

/** Between a cell the keys came to and what lies over the rows. */
const CLEAR = 8;
/** At the foot of the window a bar can lie over the rows as well. */
const FOOT = 88;

/** The names and the heads lie over the rows: a cell reached by keys is brought out from under them. */
function showWholeCell({ target }: FocusEvent<HTMLElement>) {
  if (!(target.matches("[data-state-cell]") && target.matches(":focus-visible"))) {
    return;
  }
  const table = target.closest<HTMLElement>("section");
  const name = target.closest("tr")?.querySelector("th");
  const heads = [...(table?.parentElement?.querySelectorAll("thead") ?? [])];
  if (!(table && name)) {
    return;
  }
  const cell = target.getBoundingClientRect();
  const behindName = name.getBoundingClientRect().right + CLEAR - cell.left;
  const pastEnd = cell.right + CLEAR - table.getBoundingClientRect().right;
  if (behindName > 0) {
    table.scrollLeft -= behindName;
  } else if (pastEnd > 0) {
    table.scrollLeft += pastEnd;
  }
  const behindHead =
    Math.max(...heads.map((head) => head.getBoundingClientRect().bottom)) + CLEAR - cell.top;
  const behindFoot = cell.bottom + FOOT - window.innerHeight;
  if (behindHead > 0) {
    window.scrollBy({ behavior: "instant", top: -behindHead });
  } else if (behindFoot > 0) {
    window.scrollBy({ behavior: "instant", top: behindFoot });
  }
}

function ItemHead({ item, today }: { item: ItemCount; today: string }) {
  const needed = item.done + item.todo;
  const late = item.todo > 0 && isPast(item, today);
  return (
    <th className={`${HEAD} min-w-30`} scope="col">
      <span className="block max-w-40 whitespace-normal text-pretty font-semibold text-brand-dark [overflow-wrap:anywhere]">
        {item.title}
      </span>
      <span className="block font-normal tabular-nums">{shortLine(item)}</span>
      <span
        className={`mt-1.5 block tabular-nums ${late ? "text-portal-attention" : "font-normal text-brand-dark"}`}
      >
        {late ? `${figure(item.todo)} late` : null}
        {late ? <span className="sr-only">, </span> : null}
        <span className={late ? "sr-only" : undefined}>{doneOf(item.done, needed)}</span>
      </span>
      <span className="block w-24">
        <ProgressBar done={item.done} needed={needed} />
      </span>
    </th>
  );
}

interface TableProps {
  bar: ReactNode;
  cards: ReactNode;
  /** False on a phone, which has the cards: a hidden table would be as much to draw again. */
  drawn: boolean;
  grouped: boolean;
  items: readonly ItemCount[];
  marks: Marks;
  /** Null where nothing on the list can be set for many at once. */
  selection: Selection | null;
  today: string;
  travellers: Travellers;
}

/** The column names, drawn a second time over a table that scrolls sideways. */
function Head({
  copy = false,
  grouped,
  items,
  selection,
  today,
}: Pick<TableProps, "grouped" | "items" | "selection" | "today"> & { copy?: boolean }) {
  return (
    <thead className="sticky in-data-wide:top-auto top-(--portal-column-names-top) z-20">
      <tr className="bg-white">
        {selection ? (
          <th className={TICK_HEAD}>
            <Checkbox
              aria-label="Select every traveller shown"
              checked={selection.allShown}
              className="flex pointer-coarse:size-11 size-10 cursor-pointer items-center justify-center"
              indeterminate={selection.ids.length > 0 && !selection.allShown}
              onCheckedChange={selection.toggleShown}
              tabIndex={copy ? -1 : undefined}
            />
          </th>
        ) : null}
        <th className={`${HEAD} ${desktopPinnedColumnClass("identity", "header")}`} scope="col">
          Traveller
        </th>
        {grouped ? (
          <th className={HEAD} scope="col">
            Group
          </th>
        ) : null}
        {items.map((item) => (
          <ItemHead item={item} key={item.id} today={today} />
        ))}
      </tr>
    </thead>
  );
}

function Row({
  grouped,
  items,
  marks,
  onToggle,
  row,
  selected,
  today,
}: Pick<TableProps, "grouped" | "items" | "marks" | "today"> & {
  onToggle: ((id: TravellerId) => void) | null;
  row: TravellerRow;
  selected: boolean;
}) {
  return (
    <tr
      className={`group/row ${selected ? "bg-portal-accent-soft" : "bg-white hover:bg-brand-light"}`}
      data-traveller={row.travellerId}
    >
      {onToggle ? (
        <td className="w-11 border-brand-border border-b pl-1.5 group-last/row:border-b-0">
          <Checkbox
            aria-label={`Select ${row.fullName}`}
            checked={selected}
            className="flex size-11 shrink-0 cursor-pointer items-center justify-center"
            onCheckedChange={() => onToggle(row.travellerId)}
          />
        </td>
      ) : null}
      <th className={`${CELL} ${NAME} font-medium`} scope="row">
        {row.fullName}
      </th>
      {grouped ? (
        <td className={`${CELL} whitespace-nowrap text-brand-muted`}>
          {row.groupCode ?? "No group"}
        </td>
      ) : null}
      {items.map((item) => {
        const own = marks.stateOf(row, item.id);
        return (
          <td className={CELL} key={item.id}>
            {own ? (
              <StateCell
                fullName={row.fullName}
                item={item}
                onChoose={(state: State) => marks.mark(item, state, row.travellerId)}
                saving={own.saving}
                state={own.state}
                today={today}
                updatedAt={own.updatedAt}
              />
            ) : null}
          </td>
        );
      })}
    </tr>
  );
}

/** Ticking one traveller draws that row again, not the page of them. */
const MemoRow = memo(Row);

function WaitingRow({ columns }: { columns: number }) {
  return (
    <tr aria-busy="true">
      <td className={CELL} colSpan={columns}>
        <span className="block h-4 w-1/4 rounded bg-brand-dark/5" />
      </td>
    </tr>
  );
}

/** Travellers by item. The names stay at the left and the items' heads at the top. */
export function TravellerTable({
  bar,
  cards,
  drawn,
  grouped,
  items,
  marks,
  selection,
  today,
  travellers,
}: TableProps) {
  const { loading, rows, shown } = travellers;
  const columns = items.length + 1 + Number(grouped) + Number(selection !== null);
  const head = { grouped, items, selection, today };
  return (
    <div className={TABLE_BOX}>
      <SelectableDataTableFrame
        bulkBar={bar}
        cards={cards}
        contentKey={`${items.map(({ id }) => id).join()} ${shown.length} ${loading}`}
        headCopy={<Head {...head} copy />}
        tableClassName={TABLE}
      >
        {drawn ? (
          <table className={TABLE}>
            <caption className="sr-only">Where each traveller is with each item</caption>
            <Head {...head} />
            <tbody onFocusCapture={showWholeCell} onKeyDownCapture={moveAmongCells}>
              {shown.map((id) => {
                const row = rows.get(id);
                if (!row) {
                  return loading ? <WaitingRow columns={columns} key={id} /> : null;
                }
                return (
                  <MemoRow
                    grouped={grouped}
                    items={items}
                    key={id}
                    marks={marks}
                    onToggle={selection ? selection.toggle : null}
                    row={row}
                    selected={selection ? selection.has(id) : false}
                    today={today}
                  />
                );
              })}
            </tbody>
          </table>
        ) : null}
      </SelectableDataTableFrame>
    </div>
  );
}
