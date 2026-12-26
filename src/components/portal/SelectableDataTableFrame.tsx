"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import type { MouseEvent, ReactNode, RefObject } from "react";
import { useLayoutEffect, useRef, useState } from "react";

/** Buttons are 36px beside a mouse and 44px where they are tapped. */
const SCROLL_BUTTON =
  "grid size-9 place-items-center rounded-lg border border-brand-border bg-white text-brand-dark hover:bg-brand-light disabled:opacity-40 pointer-coarse:size-11";

const FRAME = "border-brand-border in-data-[slot=portal-panel]:border-x-0 bg-white md:block";

/** Focus that moves down the rows stops above the bulk bar, not behind it. */
const CLEAR_OF_BULK_BAR = "[&_:is(a,button,[role=checkbox])]:scroll-mb-20";

interface ScrollState {
  canScrollLeft: boolean;
  canScrollRight: boolean;
  overflow: boolean;
}

const FITS: ScrollState = { canScrollLeft: false, canScrollRight: false, overflow: false };

function sameScrollState(left: ScrollState, right: ScrollState) {
  return (
    left.canScrollLeft === right.canScrollLeft &&
    left.canScrollRight === right.canScrollRight &&
    left.overflow === right.overflow
  );
}

function readScrollState(node: HTMLElement): ScrollState {
  const overflow = node.scrollWidth > node.clientWidth + 1;
  return {
    canScrollLeft: overflow && node.scrollLeft > 1,
    canScrollRight: overflow && node.scrollLeft + node.clientWidth < node.scrollWidth - 1,
    overflow,
  };
}

/** Keeps the copy's columns as wide as the table's, and scrolled sideways to the same place. */
function useFollowedTable({
  contentKey,
  copyRef,
  scrollRef,
}: {
  contentKey: string;
  copyRef: RefObject<HTMLDivElement | null>;
  scrollRef: RefObject<HTMLElement | null>;
}) {
  const [widths, setWidths] = useState<readonly number[]>([]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: Another set of columns brings other header cells to measure.
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    const copy = copyRef.current;
    if (!(scroller && copy)) {
      return;
    }
    const cells = [...scroller.querySelectorAll("thead th")];
    const follow = () => {
      copy.scrollLeft = scroller.scrollLeft;
    };
    const measure = () => {
      const next = cells.map((cell) => cell.getBoundingClientRect().width);
      setWidths((current) => (current.join() === next.join() ? current : next));
    };
    measure();
    const observer = "ResizeObserver" in globalThis ? new ResizeObserver(measure) : null;
    for (const cell of cells) {
      observer?.observe(cell);
    }
    scroller.addEventListener("scroll", follow, { passive: true });
    return () => {
      observer?.disconnect();
      scroller.removeEventListener("scroll", follow);
    };
  }, [contentKey, copyRef, scrollRef]);

  // The copy can only be scrolled as far as its columns reach.
  // biome-ignore lint/correctness/useExhaustiveDependencies: Runs again when the columns have their widths.
  useLayoutEffect(() => {
    if (copyRef.current && scrollRef.current) {
      copyRef.current.scrollLeft = scrollRef.current.scrollLeft;
    }
  }, [copyRef, scrollRef, widths]);

  return widths;
}

/** A click sorts, but focus stays where it was: this drawing is hidden from assistive technology. */
function keepFocus(event: MouseEvent) {
  event.preventDefault();
}

/**
 * The column names of a table too wide for the page. Its box scrolls sideways, and a box that scrolls
 * holds its own header, so a second drawing lies over the first and stays when the page scrolls. It takes
 * no space, and makes way while the keyboard is in the real one.
 */
function PinnedColumnNames({
  children,
  contentKey,
  scrollRef,
  scrollState,
  tableClassName,
}: {
  children: ReactNode;
  contentKey: string;
  scrollRef: RefObject<HTMLElement | null>;
  scrollState: ScrollState;
  tableClassName: string;
}) {
  const copyRef = useRef<HTMLDivElement>(null);
  const widths = useFollowedTable({ contentKey, copyRef, scrollRef });
  return (
    <div
      aria-hidden
      className="sticky top-[calc(var(--portal-column-names-top)-1px)] z-20 hidden h-0 group-has-[section_thead_:focus-visible]/frame:invisible md:block"
      data-slot="pinned-column-names"
      onMouseDown={keepFocus}
    >
      <div className="absolute inset-x-0 top-0 bg-white">
        <div
          className={`group/table overflow-hidden in-data-[slot=portal-panel]:rounded-none rounded-t-xl border border-b-0 ${FRAME}`}
          data-more-left={scrollState.canScrollLeft || undefined}
          data-more-right={scrollState.canScrollRight || undefined}
          ref={copyRef}
        >
          <table
            className={`${tableClassName} table-fixed`}
            style={{ width: widths.reduce((total, width) => total + width, 0) }}
          >
            <colgroup>
              {widths.map((width, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a column is only its place in the row here.
                <col key={index} style={{ width }} />
              ))}
            </colgroup>
            {children}
          </table>
        </div>
      </div>
    </div>
  );
}

/**
 * Which way the table can still scroll. Read again when its content or the window changes, and before
 * the first paint: the scroll buttons stand above the rows and must not push them down afterwards.
 */
function useScrollState(scrollRef: RefObject<HTMLElement | null>, contentKey: string) {
  const [scrollState, setScrollState] = useState(FITS);

  // biome-ignore lint/correctness/useExhaustiveDependencies: Recheck overflow whenever paged or visible table content changes.
  useLayoutEffect(() => {
    const node = scrollRef.current;
    if (!node) {
      return;
    }

    const updateScrollState = () => {
      const next = readScrollState(node);
      setScrollState((current) => (sameScrollState(current, next) ? current : next));
    };

    updateScrollState();
    const resizeObserver =
      "ResizeObserver" in globalThis ? new globalThis.ResizeObserver(updateScrollState) : null;
    resizeObserver?.observe(node);
    node.addEventListener("scroll", updateScrollState, { passive: true });
    window.addEventListener("resize", updateScrollState);

    return () => {
      resizeObserver?.disconnect();
      node.removeEventListener("scroll", updateScrollState);
      window.removeEventListener("resize", updateScrollState);
    };
  }, [contentKey, scrollRef]);

  return scrollState;
}

function scrollSideways(node: HTMLElement | null, direction: "left" | "right") {
  if (!node) {
    return;
  }
  const distance = Math.max(node.clientWidth * 0.7, 160);
  const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  node.scrollBy({
    behavior: prefersReducedMotion ? "auto" : "smooth",
    left: direction === "left" ? -distance : distance,
  });
}

function ScrollButtons({
  scrollRef,
  scrollState,
}: {
  scrollRef: RefObject<HTMLElement | null>;
  scrollState: ScrollState;
}) {
  return (
    <div className="flex gap-1 max-md:hidden">
      <button
        aria-label="Scroll table left"
        className={SCROLL_BUTTON}
        disabled={!scrollState.canScrollLeft}
        onClick={() => scrollSideways(scrollRef.current, "left")}
        type="button"
      >
        <ChevronLeft aria-hidden size={16} />
      </button>
      <button
        aria-label="Scroll table right"
        className={SCROLL_BUTTON}
        disabled={!scrollState.canScrollRight}
        onClick={() => scrollSideways(scrollRef.current, "right")}
        type="button"
      >
        <ChevronRight aria-hidden size={16} />
      </button>
    </div>
  );
}

/** Above the table: a word that more columns wait, the list's own controls, and the scroll buttons. */
function TableControls({
  controls,
  scrollRef,
  scrollState,
  showHints,
}: {
  controls?: ReactNode;
  scrollRef: RefObject<HTMLElement | null>;
  scrollState: ScrollState;
  showHints: boolean;
}) {
  if (!(controls || showHints)) {
    return null;
  }
  return (
    <div
      className={`mb-2 flex items-center justify-end gap-2 text-brand-muted text-xs ${controls ? "" : "max-md:hidden"}`}
      data-slot="table-controls"
    >
      {showHints ? <span className="mr-auto max-md:hidden">Scroll for more columns</span> : null}
      {controls}
      {showHints ? <ScrollButtons scrollRef={scrollRef} scrollState={scrollState} /> : null}
    </div>
  );
}

/**
 * The box around a desktop table. The page scrolls, never the box, up and down; sideways the box scrolls
 * when the columns do not fit. Either way the column names stay under the page head.
 */
export function SelectableDataTableFrame({
  bulkBar,
  cards,
  children,
  contentKey,
  controls,
  headCopy,
  scrollHints = true,
  tableClassName,
  waiting = false,
}: {
  /** What to do with the ticked rows. It takes its place below them, so ticking moves no row. */
  bulkBar?: ReactNode;
  /** The phone version of the same rows, which shares the Columns menu. */
  cards: ReactNode;
  children: ReactNode;
  /** Changes with the rows on the page and the columns shown. */
  contentKey: string;
  controls?: ReactNode;
  /** The column names again, drawn over a table that scrolls sideways. */
  headCopy: ReactNode;
  scrollHints?: boolean;
  tableClassName: string;
  /** The rows still answer the last filter; the ones asked for are on their way. */
  waiting?: boolean;
}) {
  const scrollRef = useRef<HTMLElement>(null);
  const scrollState = useScrollState(scrollRef, contentKey);
  const showHints = scrollHints && scrollState.overflow;
  const rowsClass = `${waiting ? "portal-waiting" : ""} ${bulkBar ? CLEAR_OF_BULK_BAR : ""}`;

  return (
    <div className="portal-record-frame group/frame relative">
      <TableControls
        controls={controls}
        scrollRef={scrollRef}
        scrollState={scrollState}
        showHints={showHints}
      />
      <div className={rowsClass}>{cards}</div>
      {scrollState.overflow ? (
        <PinnedColumnNames
          contentKey={contentKey}
          scrollRef={scrollRef}
          scrollState={scrollState}
          tableClassName={tableClassName}
        >
          {headCopy}
        </PinnedColumnNames>
      ) : null}
      <section
        aria-label="Scrollable records table"
        className={`group/table hidden in-data-[slot=portal-panel]:rounded-none rounded-xl border focus-visible:outline focus-visible:outline-2 focus-visible:outline-citius-blue ${FRAME} ${scrollState.overflow ? "overflow-x-auto" : "overflow-clip"} ${rowsClass}`}
        data-more-left={scrollState.canScrollLeft || undefined}
        data-more-right={scrollState.canScrollRight || undefined}
        data-wide={scrollState.overflow || undefined}
        ref={scrollRef}
        tabIndex={scrollState.overflow ? 0 : undefined}
      >
        {children}
      </section>
      {bulkBar ? (
        <div className="portal-bulk-bar sticky bottom-0 z-20 mt-3 lg:bottom-(--portal-panel-inset)">
          {bulkBar}
        </div>
      ) : null}
    </div>
  );
}
