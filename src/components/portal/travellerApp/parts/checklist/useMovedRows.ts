"use client";

import { type RefObject, useLayoutEffect, useRef } from "react";

const rowsOf = (list: HTMLElement) => [...list.querySelectorAll<HTMLElement>("[data-item-id]")];

/** Movement is for the pointer, and only where the person has not asked for less of it. */
const mayMove = () =>
  document.documentElement.dataset.portalInput !== "key" &&
  !window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Rows that change places slide there, so it is seen which one moved. Call the result just before
 * the order changes. The button that was pressed keeps the focus, which a moved element loses.
 */
export function useMovedRows(listRef: RefObject<HTMLElement | null>, order: string) {
  const before = useRef<{ held: Element | null; tops: Map<string, number> } | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: another order is what there is to show.
  useLayoutEffect(() => {
    const list = listRef.current;
    const was = before.current;
    before.current = null;
    if (!(list && was)) {
      return;
    }
    if (was.held instanceof HTMLElement && was.held !== document.activeElement) {
      was.held.focus({ preventScroll: true });
    }
    if (!mayMove()) {
      return;
    }
    const { easing, duration } = {
      duration: 200,
      easing: getComputedStyle(list).getPropertyValue("--portal-ease-out").trim() || "ease-out",
    };
    for (const row of rowsOf(list)) {
      const by = (was.tops.get(row.dataset.itemId ?? "") ?? Number.NaN) - row.offsetTop;
      if (by) {
        row.animate?.([{ transform: `translateY(${by}px)` }, { transform: "none" }], {
          duration,
          easing,
        });
      }
    }
  }, [listRef, order]);

  return () => {
    const list = listRef.current;
    before.current = list && {
      held: document.activeElement,
      tops: new Map(rowsOf(list).map((row) => [row.dataset.itemId ?? "", row.offsetTop])),
    };
  };
}
