function LoadingBlock({ className = "" }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={`rounded-md bg-brand-light motion-safe:animate-pulse ${className}`}
    />
  );
}

/**
 * Mirrors the head every view of Sales Queries shares: title row, stage bar, then the toolbar, whose
 * controls stand below the search on a phone.
 */
export function QueriesHeadLoading() {
  return (
    <div
      className="portal-list-head top-[var(--portal-chrome-height)] -mt-3 mb-4 grid gap-3 border-brand-border border-b bg-white py-3 lg:sticky"
      data-testid="queries-loading-toolbar"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1.5 md:flex-row md:items-center md:gap-3">
          <LoadingBlock className="h-5 w-40" />
          <LoadingBlock className="h-3 w-28" />
        </div>
        <LoadingBlock className="h-[var(--portal-toolbar-height)] w-28 shrink-0" />
      </div>
      <div>
        <div className="flex h-4 items-center">
          <LoadingBlock className="h-1.5 flex-1" />
        </div>
        <div className="flex h-[var(--portal-toolbar-height)] items-center">
          <LoadingBlock className="h-4 w-full md:w-96" />
        </div>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-2 md:flex-nowrap">
        <LoadingBlock className="h-[var(--portal-toolbar-height)] min-w-20 flex-1 max-md:basis-full md:max-w-72" />
        <LoadingBlock className="h-[var(--portal-toolbar-height)] w-11 shrink-0 md:w-24" />
        <LoadingBlock className="ms-auto h-[var(--portal-toolbar-height)] w-11 shrink-0 md:w-28" />
      </div>
    </div>
  );
}
