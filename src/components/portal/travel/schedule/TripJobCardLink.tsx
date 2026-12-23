import Link from "next/link";
import type { ScheduledTrip } from "./trips";

export function TripJobCardLink({
  className = "",
  trip,
}: {
  className?: string;
  trip: ScheduledTrip;
}) {
  return trip.jobCardId ? (
    <Link
      className={`whitespace-nowrap text-citius-blue underline-offset-2 hover:underline ${className}`}
      href={`/portal/job-cards/${trip.jobCardId}`}
      prefetch={false}
    >
      <span className="sr-only">Job Card </span>
      {trip.jobCode}
    </Link>
  ) : null;
}
