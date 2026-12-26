import { travellerTicketsHref } from "@/lib/portal/ticketingHrefs";
import { usePartPlace } from "../../partPlace";
import { type Flight, type HiddenWords, legRoute, legTimes } from "./tripWords";
import { WayLink } from "./WayLink";

const META = "text-[length:var(--portal-meta-size)]";

/** How many of the people a flight is for see it in their app. */
function Seen({ isFor, seenBy }: { isFor: number; seenBy: number }) {
  if (isFor === 0) {
    return <span className="text-brand-muted text-sm">Nobody in it yet</span>;
  }
  const all = seenBy === isFor;
  return (
    <span
      className={`flex items-center gap-2 text-sm tabular-nums ${all ? "text-brand-muted" : "text-portal-attention"}`}
    >
      {all ? null : (
        <span aria-hidden className="size-2 shrink-0 rounded-full bg-portal-attention-mark" />
      )}
      {seenBy.toLocaleString("en-IN")} of {isFor.toLocaleString("en-IN")} see it
    </span>
  );
}

/** One flight, each leg on its own lines, with how many travellers see it. */
export function FlightRow({
  explained,
  flight,
  hidden,
  onSee,
  unseenNamed,
}: {
  /** A flight above it already says why and what to do. */
  explained: boolean;
  flight: Flight;
  hidden: HiddenWords | null;
  /** Goes to the travellers named below, when they are the ones this flight misses. */
  onSee: () => void;
  unseenNamed: number | null;
}) {
  const { jobCardId } = usePartPlace();
  const { groupCode, isFor, legs, route, seenBy } = flight;
  const counted = isFor !== null && seenBy !== null;
  const unseen = counted ? isFor - seenBy : 0;
  return (
    <li className="py-2.5">
      <div className="flex min-h-9 flex-wrap items-center gap-x-6 gap-y-1">
        <div className="min-w-0 flex-1 basis-56 space-y-2 break-words">
          {legs.map((leg) => (
            <div key={leg.id}>
              <p className="font-medium text-brand-dark text-sm">
                {legRoute(leg, route)}, {leg.flightNumber}
              </p>
              <p className={`mt-0.5 text-brand-muted tabular-nums ${META}`}>
                {legTimes(leg)}
                {groupCode && leg === legs[0] ? ` · Only ${groupCode}` : ""}
              </p>
            </div>
          ))}
        </div>
        {counted ? (
          <div className="flex items-center gap-x-4">
            <Seen isFor={isFor} seenBy={seenBy} />
            {unseen > 0 && unseen === unseenNamed ? (
              <button className="portal-quiet-btn mr-0 text-sm!" onClick={onSee} type="button">
                See the {unseen}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      {hidden ? (
        <div className="mt-1.5 max-w-prose text-pretty text-sm">
          <p className="font-medium text-brand-dark">{hidden.title}</p>
          {explained ? null : (
            <p className={`mt-0.5 text-brand-muted ${META}`}>
              {hidden.text} <WayLink href={hidden.href}>{hidden.link}</WayLink>
            </p>
          )}
          {hidden.cancelled ? (
            <p className={`mt-0.5 text-brand-muted ${META}`}>
              {hidden.cancelled}{" "}
              <WayLink href={travellerTicketsHref(jobCardId)}>Open tickets</WayLink>
            </p>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
