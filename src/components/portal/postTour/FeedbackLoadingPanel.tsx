import { SkeletonMobileCards, SkeletonTable } from "@/components/motion-ui/skeleton";

/** Holds the place of the page head and the list of Job Cards while the page loads. */
export function FeedbackLoadingPanel() {
  return (
    <section aria-busy="true" aria-label="Loading post-tour feedback">
      <p className="sr-only" role="status">
        Loading post-tour feedback...
      </p>
      <div className="portal-list-head -mt-3 mb-4 grid gap-3 border-brand-border border-b bg-white py-3">
        {["h-6 w-48", "h-9 w-24"].map((size) => (
          <div
            aria-hidden
            className={`rounded-md bg-brand-light motion-safe:animate-pulse ${size}`}
            key={size}
          />
        ))}
      </div>
      <div
        aria-hidden
        className="mb-4 h-[2.625rem] w-full max-w-md rounded-md bg-brand-light motion-safe:animate-pulse max-md:h-[3.125rem]"
      />
      <SkeletonMobileCards />
      <div className="hidden md:block">
        <SkeletonTable columnCount={5} rowCount={25} />
      </div>
    </section>
  );
}
