import { Skeleton } from "@/components/motion-ui/skeleton";
import { LEAVE_TYPES } from "@/lib/portal/constants";

/** One balance for each kind of leave, in the grid the real ones use. */
export function LeaveBalancesRowLoading() {
  return (
    <div
      aria-hidden="true"
      className="grid grid-cols-[repeat(auto-fit,minmax(6.5rem,1fr))] gap-x-4 gap-y-3"
    >
      {LEAVE_TYPES.map((type) => (
        <div className="grid h-12 content-center gap-2" key={type}>
          <Skeleton className="h-3 w-16" />
          <Skeleton className="h-5 w-10" />
        </div>
      ))}
    </div>
  );
}

/** The balances before the page knows whether requests to decide stand above them. */
export function LeaveBalancesLoading() {
  return (
    <div aria-hidden="true" data-slot="leave-balances-loading">
      <div className="mb-3">
        <div className="flex h-6 items-center">
          <Skeleton className="h-4 w-36" />
        </div>
        <div className="mt-0.5 h-5 max-md:h-10">
          <Skeleton className="h-3.5 w-full max-w-xl" />
        </div>
      </div>
      <LeaveBalancesRowLoading />
    </div>
  );
}
