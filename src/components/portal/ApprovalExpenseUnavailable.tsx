import Link from "next/link";
import { buttonVariants } from "@/components/ui/application-button-variants";

/** A decided approval whose expense the caller cannot open, as a record that is not available. */
export default function ApprovalExpenseUnavailable() {
  return (
    <div className="py-2" data-portal-route-error="missing" role="alert">
      <h1 className="font-heading font-semibold text-[length:var(--portal-record-title-size)] text-brand-dark leading-tight">
        This expense is not available
      </h1>
      <p className="mt-3 max-w-prose text-brand-muted text-sm">
        It may have been deleted, or you may not have access to it.
      </p>
      <div className="mt-6 flex flex-wrap gap-3">
        <Link
          className={buttonVariants({ variant: "primary" })}
          href="/portal/expenses"
          prefetch={false}
        >
          Go to Expenses
        </Link>
      </div>
    </div>
  );
}
