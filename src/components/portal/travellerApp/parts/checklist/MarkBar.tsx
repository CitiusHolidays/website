// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { Loader2, MoreHorizontal } from "lucide-react";
import { useState } from "react";
import { PortalActionMenu } from "@/components/portal/PortalActionMenu";
import { Button } from "@/components/ui/application-button";
import { Select } from "@/components/ui/application-select";
import { figure } from "./checklistWords";
import { inSentence, MOST_AT_ONCE, type State } from "./gridData";
import type { Item } from "./itemEdits";
import type { Marks } from "./useMarks";
import type { Selection } from "./useSelection";

const OTHER =
  "flex min-h-10 w-full items-center rounded-lg px-3 py-2 text-left font-medium text-brand-dark text-sm data-[highlighted]:bg-brand-light pointer-coarse:min-h-11";

/** What to do with everyone chosen: Citius confirms an item for all of them, or for nobody. */
export function MarkBar({
  inItem,
  items,
  listed,
  marks,
  selection,
}: {
  /** The item is named above the list already, so the button need not. */
  inItem: boolean;
  /** What can be set for many. One item needs no list to choose from. */
  items: readonly Item[];
  /** How many are listed, on screen or not. */
  listed: number;
  marks: Marks;
  selection: Selection;
}) {
  const [itemId, setItemId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const item = items.find(({ id }) => id === itemId) ?? items[0];
  const count = selection.ids.length;
  if (!item || count === 0) {
    return null;
  }
  const tooMany = count > MOST_AT_ONCE;
  const busy = marks.markingMany;
  const run = async (state: State) => {
    if (await marks.markMany(item, state, selection.ids)) {
      selection.clear();
    }
  };
  const people = figure(count);
  return (
    <div className="mx-auto flex w-fit max-w-full flex-wrap items-center justify-end gap-x-3 gap-y-2 rounded-xl border border-brand-border bg-white py-2.5 pr-2.5 pl-4 shadow-portal max-md:w-full">
      <p className="mr-auto font-medium text-brand-dark text-sm tabular-nums" role="status">
        {people} selected
      </p>
      {selection.allShown && count < listed ? (
        <button className="portal-quiet-btn mr-0!" onClick={selection.selectAll} type="button">
          Select all {figure(listed)}
        </button>
      ) : null}
      <button className="portal-quiet-btn mr-0!" onClick={selection.clear} type="button">
        Clear
      </button>
      {tooMany ? (
        <p className="text-brand-dark text-sm">Choose up to {MOST_AT_ONCE} at a time.</p>
      ) : (
        <>
          {items.length > 1 ? (
            <Select
              aria-label="Which item"
              className="portal-field min-h-10 w-48 max-md:flex-1"
              onValueChange={setItemId}
              options={items.map(({ id, title }) => ({ label: title, value: id }))}
              value={item.id}
            />
          ) : null}
          <PortalActionMenu
            aria-label="Set it to something else"
            contentClassName="flex w-max min-w-52 flex-col gap-0.5 p-1.5"
            fitContent
            onOpenChange={setOpen}
            open={open}
            side="top"
            trigger={(trigger) => (
              <button
                {...trigger}
                aria-label="Set it to something else"
                className="portal-record-icon-btn border border-brand-border"
                disabled={busy}
                type="button"
              >
                <MoreHorizontal aria-hidden size={16} />
              </button>
            )}
          >
            <button className={OTHER} onClick={() => run("not_needed")} type="button">
              Not needed for {people}
            </button>
            <button className={OTHER} onClick={() => run("todo")} type="button">
              Back to do for {people}
            </button>
          </PortalActionMenu>
          <Button
            aria-busy={busy || undefined}
            className="portal-primary-btn portal-record-main whitespace-nowrap max-md:flex-1"
            disabled={busy}
            onClick={() => run("done")}
            type="button"
          >
            {busy ? <Loader2 aria-hidden className="animate-spin" size={15} /> : null}
            {inItem || items.length > 1 ? (
              `Confirm for ${people}`
            ) : (
              <span className="max-w-80 truncate">
                Confirm {inSentence(item.title)} for {people}
              </span>
            )}
          </Button>
        </>
      )}
    </div>
  );
}
