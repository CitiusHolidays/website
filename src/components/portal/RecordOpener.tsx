import Link from "next/link";
import { type KeyboardEvent, useEffect } from "react";
import { browserSavesData, listShows } from "@/lib/portal/lateCode";
import { RECORD_OPENER_SLOT } from "@/lib/portal/recordRowClick";

const OPENER =
  "absolute inset-0 cursor-pointer rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-citius-blue focus-visible:-outline-offset-2";

/** Space opens a row's link, as it opens the button on lists that use the drawer. */
function followOnSpace(event: KeyboardEvent<HTMLAnchorElement>) {
  if (event.key === " ") {
    event.preventDefault();
    event.currentTarget.click();
  }
}

/**
 * The real control behind a clickable row or card: a button, or a link when the record has its own
 * page. It fills its positioned parent and sits under the content, so the content can hold its own
 * controls and its text can be selected. The record drawer finds it by `data-record-opener` to give
 * focus back to the record it last showed. All links of a list open one kind of page, so its shell is
 * fetched once, a few KB, as soon as the first link shows.
 */
export function RecordOpener({
  href,
  id,
  label,
  onOpen,
  open,
}: {
  href?: string;
  id: string;
  label: string;
  onOpen?: () => void;
  open: boolean;
}) {
  useEffect(listShows, []);
  const shared = {
    "aria-current": open || undefined,
    "aria-label": `Open ${label}`,
    className: OPENER,
    "data-record-opener": id,
    "data-slot": RECORD_OPENER_SLOT,
  };
  return href ? (
    <Link
      {...shared}
      href={href}
      onKeyDown={followOnSpace}
      prefetch={browserSavesData() ? false : "auto"}
    />
  ) : (
    <button {...shared} onClick={onOpen} type="button" />
  );
}
