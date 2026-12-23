"use client";

import Link from "next/link";
import { useId } from "react";
import { Button } from "@/components/ui/application-button";
import { Skeleton } from "@/components/ui/skeleton";

const PLACEHOLDER_ROWS = Array.from({ length: 9 }, (_, index) => `row-${index}`);
/** The title line, then one placeholder row and its gap. */
const PLACEHOLDER_TITLE_HEIGHT = 36;
const PLACEHOLDER_ROW_HEIGHT = 56;

const MORE_CLASS =
  "inline-flex items-center font-medium text-[length:var(--portal-meta-size)] text-citius-blue hover:underline pointer-coarse:min-h-11 max-lg:min-h-11";

/**
 * Where the rest of a block is: a page (`href`), or the rows below (`onClick`). `all` says what
 * "See all" means to somebody who hears the link without its heading; `label` is said as it is.
 */
export function HomeMore({ all, expanded, href, label, onClick }) {
  const words = label ?? (
    <>
      {expanded ? "See fewer" : "See all"}
      <span className="sr-only">&nbsp;{all}</span>
    </>
  );
  return href ? (
    <Link className={MORE_CLASS} href={href} prefetch={false}>
      {words}
    </Link>
  ) : (
    <button aria-expanded={expanded} className={MORE_CLASS} onClick={onClick} type="button">
      {words}
    </button>
  );
}

/**
 * One block of the home: a heading with its true count, one link to the whole list, the content.
 * `aside` takes the place of `link` where the way to the rest is more than one link.
 */
export function HomeSection({ aside, children, count, headingRef, link, note, title }) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="min-w-0 border-brand-border border-t pt-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2
          className="font-heading font-semibold text-base text-brand-dark outline-none"
          id={headingId}
          ref={headingRef}
          tabIndex={-1}
        >
          {title}
          {count ? (
            <span className="ms-2 font-medium font-sans text-brand-muted text-sm tabular-nums">
              {count}
            </span>
          ) : null}
        </h2>
        {aside}
        {link ? <HomeMore {...link} /> : null}
        {note ? (
          <p className="w-full text-[length:var(--portal-meta-size)] text-brand-muted">{note}</p>
        ) : null}
      </div>
      {children}
    </section>
  );
}

/** An empty queue is one calm line, so the next block moves up. `lineRef` lets it take focus. */
export function HomeEmptyLine({ children, lineRef }) {
  return (
    <p
      className="border-brand-border border-t pt-5 text-brand-muted text-sm outline-none"
      data-home-empty
      ref={lineRef}
      tabIndex={lineRef ? -1 : undefined}
    >
      {children}
    </p>
  );
}

/** One line in the place of a block whose read failed. The rest of the home goes on. */
export function HomeBlockFailed({ label, onRetry }) {
  const lineId = useId();
  return (
    <div
      className="flex flex-wrap items-center gap-x-4 gap-y-2 border-brand-border border-t pt-5"
      data-home-empty
      data-home-failed
    >
      <p className="text-brand-muted text-sm" id={lineId} role="status">
        {`${label.charAt(0).toUpperCase()}${label.slice(1)} could not be loaded.`}
      </p>
      <Button
        aria-describedby={lineId}
        className="portal-small-btn max-lg:min-h-11!"
        onClick={onRetry}
        type="button"
      >
        Try again
      </Button>
    </div>
  );
}

/** Holds the size of the block it stands for. It never shows a number. */
export function HomeBlockSkeleton({ height, label, narrowHeight = height, phoneHeight }) {
  const rows = Math.floor((height - PLACEHOLDER_TITLE_HEIGHT) / PLACEHOLDER_ROW_HEIGHT);
  return (
    <div className="@container min-w-0 border-brand-border border-t pt-5" data-home-loading>
      <output
        aria-busy="true"
        aria-label={`Loading ${label}`}
        className="block min-h-(--home-block) max-sm:min-h-(--home-block-phone) sm:max-xl:@max-[43.5rem]:min-h-(--home-block-narrow)"
        style={{
          "--home-block": `${height}px`,
          "--home-block-narrow": `${narrowHeight}px`,
          "--home-block-phone": `${phoneHeight}px`,
        }}
      >
        <Skeleton className="h-4 w-40 rounded bg-brand-border/70" />
        <div className="mt-5 space-y-4">
          {PLACEHOLDER_ROWS.slice(0, rows).map((row) => (
            <Skeleton className="h-10 rounded-lg bg-brand-light" key={row} />
          ))}
        </div>
      </output>
    </div>
  );
}
