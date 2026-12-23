const FACT_WIDTHS = ["w-3/5", "w-4/5", "w-2/5", "w-3/5"];

/** The size of a real card, so the columns keep their shape when the cards arrive. */
export function PipelineSkeletonCard({ detailed = false }: { detailed?: boolean }) {
  return (
    <div
      aria-hidden
      className={`grid content-start gap-2.5 rounded-lg border border-brand-border bg-white p-2.5 motion-safe:animate-pulse ${
        detailed ? "h-[13.5rem]" : "h-[8.25rem] pointer-coarse:h-36 max-md:h-36"
      }`}
      data-skeleton-card
    >
      <div className="h-4 w-4/5 rounded bg-brand-light" />
      <div className="h-3 w-2/5 rounded bg-brand-light" />
      {FACT_WIDTHS.slice(0, detailed ? undefined : 2).map((width, line) => (
        <div
          className={`h-3 rounded bg-brand-light ${width}`}
          // biome-ignore lint/suspicious/noArrayIndexKey: the lines never change places.
          key={line}
        />
      ))}
    </div>
  );
}
