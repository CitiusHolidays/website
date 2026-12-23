import type { ReactNode } from "react";

/**
 * Where each part stands whatever the counts are, so a line that waits for them does not grow. On a
 * phone the counts take three equal columns; on a wide screen the note keeps to the line's height.
 */
const STEADY = {
  count: "max-md:block xl:shrink-0",
  counts: "contents max-md:grid max-md:w-full max-md:grid-cols-3 max-md:gap-x-4",
  line: "xl:flex-nowrap",
  note: "md:max-xl:basis-full xl:min-w-0 xl:leading-[1.125rem]",
  text: "xl:flex-nowrap xl:items-center",
};
const LOOSE = { count: "", counts: "contents", line: "", note: "", text: "" };

/** The counts of a list in one line above it, then what they cover. */
export function CountLine({
  action,
  counts,
  label,
  note,
  steady = false,
}: {
  action?: ReactNode;
  counts: ReadonlyArray<{ label: string; value: number | string }>;
  label: string;
  note: string;
  /** For three counts that arrive after the line is drawn. */
  steady?: boolean;
}) {
  const place = steady ? STEADY : LOOSE;
  return (
    <section
      aria-label={label}
      className={`flex min-h-9 flex-wrap items-center justify-between gap-x-6 gap-y-1 ${place.line}`}
    >
      <div
        className={`flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-1 text-sm ${place.text}`}
      >
        <dl className={place.counts}>
          {counts.map((count) => (
            <div className={`flex items-baseline gap-1.5 ${place.count}`} key={count.label}>
              <dt className="text-brand-muted">{count.label}</dt>
              <dd className="font-medium text-brand-dark tabular-nums">{count.value}</dd>
            </div>
          ))}
        </dl>
        <p
          className={`text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums ${place.note}`}
        >
          {note}
        </p>
      </div>
      {action}
    </section>
  );
}
