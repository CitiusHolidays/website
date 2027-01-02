// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { type FormEvent, type RefObject, useRef, useState } from "react";
import { PortalForm } from "@/components/portal/PortalForm";
import { UnsavedChangesProvider } from "@/components/portal/PortalUnsavedChanges";
import { SavingFields } from "@/components/portal/SavingFields";
import type { Answer } from "@/components/portal/useAnswerInView";
import { AddItem } from "./AddItem";
import { ItemRow } from "./ItemRow";
import { type Item, isReady, itemProblems, moveItem } from "./itemEdits";
import type { ItemDesk } from "./useItemDesk";
import { useMovedRows } from "./useMovedRows";

/** A date that is half typed is only in its field: closing the row would lose it. */
const HALF_TYPED = "[data-invalid-message]";

/** The items as one form: one open at a time, checked and saved together. */
export function useItemsForm({ items, saveDraft }: ItemDesk) {
  const formRef = useRef<HTMLFormElement>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  /** What the button that sent the form is for. Enter in a field sends it without one. */
  const next = useRef<(() => Answer) | null>(null);
  const send = (then: () => Answer) => {
    next.current = then;
    formRef.current?.requestSubmit();
    next.current = null;
  };
  /** Runs `then` once every item is ready; otherwise opens the first that is not and says why. */
  const whenReady = (then: () => Answer) => {
    const open = items.find(({ id }) => id === openId);
    const bad = open && !isReady(open) ? open : items.find((item) => !isReady(item));
    if (bad && bad.id !== openId) {
      setOpenId(bad.id);
      // Its fields have to be there before the form can say what they need.
      requestAnimationFrame(() => send(then));
    } else {
      send(then);
    }
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    return next.current ? next.current() : whenReady(saveDraft);
  };
  return { formRef, onSubmit, openId, setOpenId, whenReady };
}

export function ItemsForm({
  desk,
  formRef,
  onSubmit,
  openId,
  report,
  setOpenId,
}: {
  desk: ItemDesk;
  formRef: RefObject<HTMLFormElement | null>;
  onSubmit: (event: FormEvent) => Answer;
  openId: string | null;
  /** Tells the page about a date that is half typed. */
  report: (source: string, unsaved: boolean) => void;
  setOpenId: (id: string | null) => void;
}) {
  const listRef = useRef<HTMLUListElement>(null);
  const [removed, setRemoved] = useState<{ index: number; item: Item } | null>(null);
  const { edit, items, saving } = desk;
  const beforeMove = useMovedRows(listRef, items.map(({ id }) => id).join(" "));
  const open = items.find(({ id }) => id === openId);

  const focusRow = (id: string | undefined, what: string) =>
    requestAnimationFrame(() => {
      const row = id ? listRef.current?.querySelector(`[data-item-id="${id}"]`) : listRef.current;
      (row?.querySelector<HTMLElement>(what) ?? listRef.current)?.focus();
    });
  const toggle = (id: string) => {
    const half = formRef.current?.querySelector<HTMLElement>(HALF_TYPED);
    if (half) {
      half.focus();
      return;
    }
    setOpenId(id === openId ? null : id);
  };
  const add = (item: Item) => {
    edit((now) => [...now, item]);
    setRemoved(null);
    setOpenId(item.id);
    focusRow(item.id, "input");
  };
  const remove = (item: Item, index: number) => {
    edit((now) => now.filter(({ id }) => id !== item.id));
    setRemoved({ index, item });
    setOpenId(null);
    focusRow(items[index + 1]?.id ?? items[index - 1]?.id, "button");
  };
  const putBack = () => {
    if (removed) {
      const { index, item } = removed;
      edit((now) => [...now.slice(0, index), item, ...now.slice(index)]);
      setRemoved(null);
      focusRow(item.id, "button");
    }
  };
  return (
    <PortalForm
      aria-busy={saving || undefined}
      aria-label="Checklist items"
      onSubmit={onSubmit}
      problems={() => (open ? itemProblems(open) : {})}
      ref={formRef}
      saving="heldInside"
    >
      <UnsavedChangesProvider report={report}>
        <SavingFields className="min-w-0" label="Items" saving={saving}>
          <ul className="outline-none" ref={listRef} tabIndex={-1}>
            {items.map((item, index) => (
              <ItemRow
                first={index === 0}
                item={item}
                key={item.id}
                last={index === items.length - 1}
                onChange={(patch) =>
                  edit((now) => now.map((one) => (one.id === item.id ? { ...one, ...patch } : one)))
                }
                onMove={(by) => {
                  beforeMove();
                  edit((now) => moveItem(now, item.id, by));
                }}
                onRemove={() => remove(item, index)}
                onToggle={() => toggle(item.id)}
                open={item.id === openId}
              />
            ))}
          </ul>
          {items.length === 0 ? (
            <p className="pb-4 text-brand-muted text-sm">
              Nothing on the list. Add what travellers have to do before they go.
            </p>
          ) : null}
          {removed ? (
            <p
              className="flex flex-wrap items-center gap-x-2 border-brand-border border-t py-1.5 text-brand-muted text-sm"
              role="status"
            >
              {removed.item.title.trim() || "The new item"} is off the list.
              <button className="portal-quiet-btn text-sm!" onClick={putBack} type="button">
                Put it back
              </button>
            </p>
          ) : null}
          <AddItem items={items} onAdd={add} />
        </SavingFields>
      </UnsavedChangesProvider>
    </PortalForm>
  );
}
