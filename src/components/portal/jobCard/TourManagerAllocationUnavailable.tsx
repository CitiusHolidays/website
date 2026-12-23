import Link from "next/link";
import { buttonVariants } from "@/components/ui/application-button-variants";

/** A Tour Manager allocation link whose Job Card the caller cannot open, as a record that is not available. */
export default function TourManagerAllocationUnavailable() {
  return (
    <div className="py-2" data-portal-route-error="missing" role="alert">
      <h1 className="font-heading font-semibold text-[length:var(--portal-record-title-size)] text-brand-dark leading-tight">
        This Job Card is not available
      </h1>
      <p className="mt-3 max-w-prose text-brand-muted text-sm">
        The allocation may have been removed, or your role does not include this Job Card.
      </p>
      <div className="mt-6 flex flex-wrap gap-3">
        <Link
          className={buttonVariants({ variant: "primary" })}
          href="/portal/job-cards"
          prefetch={false}
        >
          Go to Job Cards
        </Link>
      </div>
    </div>
  );
}
