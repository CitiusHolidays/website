import type { ReactNode } from "react";

/**
 * Two labels in one place, so a button keeps its width when its word turns into "Saving…". The label
 * that waits is drawn by CSS, so it is in neither the text nor the accessible name.
 */
export function SteadyLabel({
  children,
  className = "",
  label,
  saving,
  savingLabel = "Saving…",
  tableLabel = label,
}: {
  /** What to draw for `label` when plain text is not enough. */
  children?: ReactNode;
  className?: string;
  label: string;
  saving: boolean;
  /** What to say while it runs, when that is not saving. */
  savingLabel?: string;
  /** The shorter word a table row shows from 768px up. */
  tableLabel?: string;
}) {
  return (
    <span className={`grid justify-items-center *:col-start-1 *:row-start-1 ${className}`}>
      <span>{saving ? savingLabel : (children ?? label)}</span>
      <span
        aria-hidden
        className="invisible max-md:after:content-[attr(data-label)] md:after:content-[attr(data-table-label)]"
        data-label={saving ? label : savingLabel}
        data-table-label={saving ? tableLabel : savingLabel}
      />
    </span>
  );
}
