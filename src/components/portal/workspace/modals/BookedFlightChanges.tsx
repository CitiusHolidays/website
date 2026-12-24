"use client";

import { Checkbox } from "@/components/ui/application-checkbox";
import { formatCount } from "@/lib/countMessage";
import { type BookedFlightChanges, changedLines } from "@/lib/portal/bookedFlightChanges";

const META = "text-[length:var(--portal-meta-size)]";

/** The booked flights an upload changes, and the box that says to change them. */
export function BookedFlightChangesQuestion({
  accepted,
  changes,
  onAccept,
}: {
  accepted: boolean;
  changes: BookedFlightChanges;
  onAccept: (accepted: boolean) => void;
}) {
  if (changes.length === 0) {
    return null;
  }
  return (
    <section className="col-span-full min-w-0">
      <h3 className="flex items-center gap-2 font-medium text-brand-dark text-sm">
        <span aria-hidden className="size-2 shrink-0 rounded-full bg-portal-attention-mark" />
        {formatCount(changes.length, "booked flight")} will change
      </h3>
      <p className={`mt-0.5 text-brand-muted ${META}`}>
        Travellers on these bookings see the change in their app at once.
      </p>
      <ul className="mt-1 divide-y divide-brand-border text-sm">
        {changes.map((change) => (
          <li className="py-3" key={change.key}>
            <p className="break-words font-medium text-brand-dark">
              {change.name}
              {change.travellers === null ? null : (
                <span className="font-normal text-brand-muted">
                  {" · "}
                  {formatCount(change.travellers, "traveller")}
                </span>
              )}
            </p>
            {changedLines(change).map(({ after, before }) => (
              <dl
                className="mt-1.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-0.5 tabular-nums"
                key={`${before} ${after}`}
              >
                <dt className="text-brand-muted">Now</dt>
                <dd className="text-brand-muted">{before}</dd>
                <dt className="text-brand-muted">Becomes</dt>
                <dd className="text-brand-dark">{after}</dd>
              </dl>
            ))}
          </li>
        ))}
      </ul>
      <Checkbox
        checked={accepted}
        className="min-h-11 gap-3 text-brand-dark text-sm"
        onCheckedChange={onAccept}
      >
        {changes.length === 1 ? "Change this booked flight" : "Change these booked flights"}
      </Checkbox>
    </section>
  );
}
