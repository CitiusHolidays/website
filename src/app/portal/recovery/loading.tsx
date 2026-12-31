import { RecoveryLoadingPanes } from "@/components/portal/recovery/RecoveryPanes";

export default function RecoveryLoading() {
  return (
    <div aria-busy="true">
      <h1 className="sr-only">Recovery</h1>
      <div className="portal-list-head -mt-3 mb-2 grid gap-3 border-brand-border border-b bg-white py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
        <div className="min-w-0">
          <h2 className="portal-page-title font-heading font-semibold text-brand-dark">Recovery</h2>
          <p className="mt-1 text-pretty text-brand-muted text-sm">
            Work that stopped before it was done, why, and what to do.
          </p>
        </div>
        <span aria-hidden className="block h-11 rounded-xl border border-brand-border sm:w-56" />
      </div>
      <RecoveryLoadingPanes />
    </div>
  );
}
