"use client";

import { ChevronDown } from "lucide-react";
import { type ReactNode, useId, useState } from "react";

/**
 * A part of a page that starts closed behind one row. `aside` and `notice` stay in view while it is
 * closed, so they are the place for what must not be missed.
 */
export function PortalDisclosureRow({
  aside,
  children,
  notice,
  title,
}: {
  aside?: ReactNode;
  children: ReactNode;
  notice?: ReactNode;
  title: string;
}) {
  const [open, setOpen] = useState(false);
  const contentId = useId();
  const toggle = () => setOpen((current) => !current);
  return (
    <section aria-label={title} className="border-brand-border border-y">
      <h2>
        <button
          aria-controls={open ? contentId : undefined}
          aria-expanded={open}
          className="flex min-h-11 w-full items-center gap-3 py-2 text-left text-[length:var(--portal-meta-size)]"
          onClick={toggle}
          type="button"
        >
          <span className="font-medium text-brand-dark text-sm">{title}</span>
          {aside}
          <ChevronDown
            aria-hidden
            className={`ms-auto shrink-0 text-brand-muted transition-transform duration-150 ease-[var(--portal-ease-out)] [html[data-portal-input=key]_&]:transition-none! ${open ? "rotate-180" : ""}`}
            size={16}
          />
        </button>
      </h2>
      {notice}
      {open ? (
        <div className="pt-1 pb-4" id={contentId}>
          {children}
        </div>
      ) : null}
    </section>
  );
}
