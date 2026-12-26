"use client";

import { useState } from "react";
import { type Group, type SentRow, sentLine, sentTo } from "./announcementWords";
import type { useSentAnnouncements } from "./useAnnouncements";

const META = "text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums";
const LONG = 320;
const MANY_LINES = 5;

const isLong = (body: string) => body.length > LONG || body.split("\n").length > MANY_LINES;

function SentAnnouncement({
  arrived,
  groups,
  row,
}: {
  /** It came while the part was open, so it fades in. */
  arrived: boolean;
  groups: readonly Group[];
  row: SentRow;
}) {
  const [whole, setWhole] = useState(false);
  const long = isLong(row.body);
  const turn = () => setWhole((shown) => !shown);
  return (
    <li
      className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 py-3 ${arrived ? "starting:opacity-0 transition-opacity duration-(--portal-t-state)" : ""}`}
    >
      <div className="min-w-0">
        <p
          className={`whitespace-pre-line break-words font-medium text-brand-dark text-sm ${long && !whole ? "line-clamp-4" : ""}`}
        >
          {row.body}
        </p>
        <p className={`mt-0.5 ${META}`}>{sentLine(row)}</p>
        {long ? (
          <button
            aria-expanded={whole}
            className="portal-quiet-btn -ml-2.5"
            onClick={turn}
            type="button"
          >
            {whole ? "Show less" : "Show all of it"}
          </button>
        ) : null}
      </div>
      <p className={`max-w-32 text-right ${META}`}>{sentTo(row, groups)}</p>
    </li>
  );
}

/** What the office sent on this trip. It can only be read: travellers may have read it too. */
export function SentList({
  groups,
  list,
}: {
  groups: readonly Group[];
  list: ReturnType<typeof useSentAnnouncements>;
}) {
  const { loading, showMore, shown } = list;
  const [openedAt] = useState(Date.now);
  return (
    <section aria-labelledby="sent-announcements" className="mt-7">
      <h4 className="font-semibold text-brand-dark text-sm" id="sent-announcements">
        Sent
      </h4>
      {loading ? (
        <div aria-busy="true" className="mt-3 h-10 rounded bg-brand-dark/5" />
      ) : (
        <ul className="divide-y divide-brand-border">
          {shown.map((row) => (
            <SentAnnouncement
              arrived={row.sharedAt > openedAt}
              groups={groups}
              key={row.id}
              row={row}
            />
          ))}
        </ul>
      )}
      {loading || shown.length > 0 ? null : (
        <p className="mt-1 text-brand-muted text-sm">Nothing sent from the office yet.</p>
      )}
      {showMore ? (
        <button className="portal-small-btn mt-2" onClick={showMore} type="button">
          Show older ones
        </button>
      ) : null}
    </section>
  );
}
