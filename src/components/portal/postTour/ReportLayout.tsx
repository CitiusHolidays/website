"use client";

import { type ReactNode, useId, useRef } from "react";
import { Button } from "@/components/ui/application-button";

const REPORT_SECTIONS = [
  "Tour details",
  "Overall tour performance",
  "Hit & Miss report",
  "Supplier performance",
  "Financial and operational closure",
  "Final assessment and ownership",
] as const;

export function ReportSection({
  children,
  help,
  number,
}: {
  children: ReactNode;
  help?: string;
  number: number;
}) {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className="scroll-mt-0 border-brand-border border-t pt-6 pb-8 first:border-t-0 first:pt-0"
      data-report-section={number}
    >
      <h4
        className="font-heading font-semibold text-base text-brand-dark outline-none"
        id={headingId}
        tabIndex={-1}
      >
        {number}. {REPORT_SECTIONS[number - 1]}
      </h4>
      {help ? (
        <p className="mt-0.5 text-[length:var(--portal-meta-size)] text-brand-muted">{help}</p>
      ) : null}
      <div className="mt-4">{children}</div>
    </section>
  );
}

/** The report under a list of its sections. A phone leaves the list out: it would push the report down. */
export function ReportLayout({ children }: { children: ReactNode }) {
  const contentRef = useRef<HTMLDivElement>(null);
  const goTo = (number: number) => {
    const section = contentRef.current?.querySelector<HTMLElement>(
      `[data-report-section="${number}"]`
    );
    section?.scrollIntoView({ block: "start" });
    section?.querySelector<HTMLElement>("h4")?.focus({ preventScroll: true });
  };
  return (
    <div className="@container">
      <nav aria-label="Report sections" className="mb-6 @md:block hidden">
        <ol className="grid grid-cols-2 gap-x-4">
          {REPORT_SECTIONS.map((title, index) => (
            <li key={title}>
              <Button
                className="portal-quiet-btn -ml-[0.6rem] text-left"
                onClick={() => goTo(index + 1)}
                type="button"
              >
                {index + 1}. {title}
              </Button>
            </li>
          ))}
        </ol>
      </nav>
      <div className="min-w-0" ref={contentRef}>
        {children}
      </div>
    </div>
  );
}
