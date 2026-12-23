import { CircleAlert } from "lucide-react";
import type { ReactNode, Ref } from "react";

/**
 * A message that stands in a part until it is dealt with: someone else changed this, a save was
 * refused, a step is needed first. `urgent` is read out at once, for something that just went wrong.
 */
export function PartNotice({
  actions,
  children,
  ref,
  title,
  urgent = false,
}: {
  actions?: ReactNode;
  children?: ReactNode;
  /** Given, a button elsewhere can lead here: the notice takes the focus, clear of the page's head. */
  ref?: Ref<HTMLDivElement>;
  title: string;
  urgent?: boolean;
}) {
  return (
    <div
      className={`flex items-start gap-2.5 rounded-[var(--portal-control-radius)] border border-portal-attention-line bg-portal-attention-soft px-3.5 py-3 text-sm ${ref ? "scroll-mt-[calc(var(--portal-chrome-height)+10rem)] focus-visible:outline-2 focus-visible:outline-citius-blue" : ""}`}
      ref={ref}
      role={urgent ? "alert" : undefined}
      tabIndex={ref ? -1 : undefined}
    >
      <CircleAlert
        aria-hidden
        className="mt-0.5 shrink-0 text-portal-attention-mark"
        size={16}
        strokeWidth={2.25}
      />
      <div className="min-w-0 flex-1">
        <p className="font-medium text-brand-dark">{title}</p>
        {children ? <div className="mt-0.5 text-brand-dark">{children}</div> : null}
        {actions ? <div className="mt-2.5 flex flex-wrap gap-2">{actions}</div> : null}
      </div>
    </div>
  );
}

const WAITING_ROWS = ["w-3/5", "w-2/5", "w-1/2", "w-1/3"];

/** Holds the place of a part's rows while they load. */
export function PartWaiting() {
  return (
    <div aria-busy="true" className="divide-y divide-brand-border" data-testid="part-waiting">
      {WAITING_ROWS.map((width) => (
        <div className="py-3.5" key={width}>
          <div className={`h-4 rounded bg-brand-dark/5 ${width}`} />
          <div className="mt-2 h-3.5 w-1/4 rounded bg-brand-dark/5" />
        </div>
      ))}
    </div>
  );
}
