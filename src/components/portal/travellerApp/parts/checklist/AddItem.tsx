// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { Plus } from "lucide-react";
import { useState } from "react";
import { PortalActionMenu } from "@/components/portal/PortalActionMenu";
import { DOCUMENT_ITEMS, type Item, MOST_ITEMS, newItem } from "./itemEdits";

const MENU_ITEM =
  "flex min-h-10 w-full flex-col justify-center rounded-lg px-3 py-2 text-left font-medium text-brand-dark text-sm data-[highlighted]:bg-brand-light pointer-coarse:min-h-11";

/** Adds an item of the office's own, or puts back a document that was taken off the list. */
export function AddItem({ items, onAdd }: { items: readonly Item[]; onAdd: (item: Item) => void }) {
  const [open, setOpen] = useState(false);
  if (items.length >= MOST_ITEMS) {
    return (
      <p className="border-brand-border border-t pt-3.5 text-brand-muted text-sm">
        A checklist holds up to {MOST_ITEMS} items.
      </p>
    );
  }
  const own = () => onAdd(newItem(crypto.randomUUID()));
  const missing = DOCUMENT_ITEMS.filter(
    ({ source }) => !items.some((item) => item.source === source)
  );
  const button = (
    <>
      <Plus aria-hidden size={16} />
      Add an item
    </>
  );
  return (
    <div className="border-brand-border border-t pt-2.5">
      {missing.length === 0 ? (
        <button
          className="portal-quiet-btn -ml-[0.6rem] gap-1.5 text-sm!"
          onClick={own}
          type="button"
        >
          {button}
        </button>
      ) : (
        <PortalActionMenu
          align="left"
          aria-label="Add an item"
          contentClassName="flex w-max min-w-52 max-w-full flex-col gap-0.5 p-1.5"
          fitContent
          // A closing menu gives the focus back to its button, which would take it from the new item's
          // name. With another item on the list it is another menu, so there is no button to go back to.
          key={items.length}
          onOpenChange={setOpen}
          open={open}
          trigger={(props) => (
            <button
              {...props}
              className="portal-quiet-btn -ml-[0.6rem] gap-1.5 text-sm!"
              type="button"
            >
              {button}
            </button>
          )}
        >
          <button className={MENU_ITEM} onClick={own} type="button">
            Your own item
          </button>
          {missing.map((item) => (
            <button
              className={MENU_ITEM}
              key={item.source}
              // The id is a part of the list; another item may already have this one.
              onClick={() =>
                onAdd(
                  items.some(({ id }) => id === item.id)
                    ? { ...item, id: crypto.randomUUID() }
                    : item
                )
              }
              type="button"
            >
              {item.title}
              <span className="font-normal text-[length:var(--portal-meta-size)] text-brand-muted">
                From the CRM
              </span>
            </button>
          ))}
        </PortalActionMenu>
      )}
    </div>
  );
}
