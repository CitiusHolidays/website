"use client";

import { Checkbox } from "@/components/ui/application-checkbox";
import { formatCount } from "@/lib/countMessage";
import { type BookedFlightChanges, changedLines } from "@/lib/portal/bookedFlightChanges";

const META = "text-[length:var(--portal-meta-size)]";

/** By how many flights change: with none, only what the app shows does. */
const ACCEPT = ["Change what they see", "Change this flight", "Change these flights"];

const WILL = {
  comes: "also show",
  leaves: "no longer show",
  moves: "show on another day or in another order",
};

type Move = NonNullable<BookedFlightChanges["apps"]>[number];

/** "“Mumbai group” will no longer show for 2 travellers: “Feeder” is on the same day." */
function moveWords({ change, name, sameDayAs, travellers }: Move) {
  const who = travellers === null ? "some travellers" : formatCount(travellers, "traveller");
  const others = sameDayAs.map((other) => `“${other}”`).join(", ");
  const why = others ? `: ${others} ${sameDayAs.length === 1 ? "is" : "are"} on the same day` : "";
  return `“${name}” will ${WILL[change]} for ${who}${why}.`;
}

/** What an upload changes for travellers with a booking, and the box that says to do it. */
export function BookedFlightChangesQuestion({
  accepted,
  changes,
  onAccept,
}: {
  accepted: boolean;
  changes: BookedFlightChanges | null;
  onAccept: (accepted: boolean) => void;
}) {
  if (!changes) {
    return null;
  }
  const { apps, flights } = changes;
  return (
    <section className="col-span-full min-w-0">
      <h3 className="flex items-center gap-2 font-medium text-brand-dark text-sm">
        <span aria-hidden className="size-2 shrink-0 rounded-full bg-portal-attention-mark" />
        {flights.length > 0
          ? `${formatCount(flights.length, "flight")} will change for travellers with a booking`
          : "Travellers with a booking will see other flights"}
      </h3>
      <p className={`mt-0.5 text-brand-muted ${META}`}>
        They see it in their app at once.
        {apps ? null : " Some may see fewer flights than now."}
      </p>
      {apps && apps.length > 0 ? (
        <ul className="mt-2 space-y-1 text-brand-dark text-sm">
          {apps.map((move) => (
            <li className="break-words" key={`${move.change} ${move.id}`}>
              {moveWords(move)}
            </li>
          ))}
        </ul>
      ) : null}
      <ul className="mt-1 divide-y divide-brand-border text-sm">
        {flights.map((change) => (
          <li className="py-3" key={change.id}>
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
        {ACCEPT[Math.min(flights.length, 2)]}
      </Checkbox>
    </section>
  );
}
