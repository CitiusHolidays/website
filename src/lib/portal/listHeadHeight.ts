/**
 * Ref callback for a page head that stays pinned while a long list scrolls. It tells the tables on the
 * same page how tall the head is, so their column names stop right under it. A head that scrolls away,
 * as on phones, counts as nothing.
 */
export function measureListHead(head: HTMLElement | null) {
  const page = head?.parentElement;
  if (!(page && "ResizeObserver" in globalThis)) {
    return;
  }
  const measure = () => {
    const pinned = window.getComputedStyle(head).position === "sticky";
    const height = pinned ? Math.floor(head.getBoundingClientRect().height) : 0;
    page.style.setProperty("--portal-list-head-height", `${height}px`);
  };
  const observer = new ResizeObserver(measure);
  observer.observe(head);
  return () => {
    observer.disconnect();
    page.style.removeProperty("--portal-list-head-height");
  };
}

/** A list sorted from its pinned column names starts again at its first row. */
export function showListStart(control: HTMLElement) {
  const frame = control.closest(".portal-record-frame");
  if (
    frame &&
    frame.getBoundingClientRect().top <
      Number.parseFloat(window.getComputedStyle(frame).scrollMarginTop)
  ) {
    frame.scrollIntoView({ block: "start" });
  }
}
