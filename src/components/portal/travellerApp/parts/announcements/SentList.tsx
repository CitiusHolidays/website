"use client";

import { useId, useState } from "react";
import { type Group, inThousands, type SentRow, sentLine, sentTo } from "./announcementWords";
import { useRecipients, type useSentAnnouncements } from "./useAnnouncements";

const META = "text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums";
const LONG = 320;
const MANY_LINES = 5;

const isLong = (body: string) => body.length > LONG || body.split("\n").length > MANY_LINES;

/** The names a message to chosen travellers went to. */
function WentTo({ id, row }: { id: string; row: SentRow }) {
  const sent = useRecipients(row.id);
  if (sent instanceof Error) {
    return (
      <p className={`mt-1 ${META}`} id={id} role="status">
        Who got this could not be read. Open the Job Card again.
      </p>
    );
  }
  return (
    <div aria-busy={sent ? undefined : true} className="mt-1" id={id}>
      {sent ? (
        <>
          <ul className="grid gap-x-6 gap-y-0.5 text-brand-dark text-sm sm:grid-cols-2">
            {sent.people.map(({ fullName, travellerId }) => (
              <li className="break-words" key={travellerId}>
                {fullName}
              </li>
            ))}
          </ul>
          {sent.gone > 0 ? (
            <p className={`mt-1 ${META}`}>
              {inThousands(sent.gone)} more {sent.gone === 1 ? "was" : "were"} on the trip then and{" "}
              {sent.gone === 1 ? "is" : "are"} deleted now.
            </p>
          ) : null}
        </>
      ) : (
        <div className="h-4 w-40 rounded bg-brand-dark/5" />
      )}
    </div>
  );
}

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
  const [names, setNames] = useState(false);
  const namesId = useId();
  const long = isLong(row.body);
  const turn = () => setWhole((shown) => !shown);
  const turnNames = () => setNames((shown) => !shown);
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
        {row.chosen ? (
          <button
            aria-controls={names ? namesId : undefined}
            aria-expanded={names}
            className={`portal-quiet-btn ${long ? "" : "-ml-2.5"}`}
            onClick={turnNames}
            type="button"
          >
            {names ? "Hide who got it" : "See who got it"}
          </button>
        ) : null}
        {names ? <WentTo id={namesId} row={row} /> : null}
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
