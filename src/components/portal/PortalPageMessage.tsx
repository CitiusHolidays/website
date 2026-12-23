import type { ComponentProps, ReactNode } from "react";

interface PortalPageMessageProps extends Omit<ComponentProps<"div">, "children" | "title"> {
  /** Links or buttons that lead on from here. */
  actions?: ReactNode;
  body: ReactNode;
  /** An `h1` only where the page has no other. */
  heading?: "div" | "h1" | "h2";
  title: ReactNode;
}

/** A page with nothing to show: no access, not found or not loaded. Centred like an empty list. */
export function PortalPageMessage({
  actions,
  body,
  heading: Heading = "h2",
  title,
  ...props
}: PortalPageMessageProps) {
  return (
    <div {...props} className="px-6 py-12 text-center md:py-20">
      <Heading className="portal-page-title text-balance font-heading font-semibold text-brand-dark">
        {title}
      </Heading>
      <p className="mx-auto mt-2 max-w-md text-pretty text-brand-muted text-sm">{body}</p>
      {actions ? <div className="mt-6 flex flex-wrap justify-center gap-3">{actions}</div> : null}
    </div>
  );
}
