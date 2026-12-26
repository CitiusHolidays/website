import { type ReactNode, useId } from "react";
import type { RecordFact } from "./RecordSection";

/*
 * What a section shows. `RecordSection` adds editing, and with it the whole form, so a page whose
 * sections are only read imports this file.
 */

export interface PlainRecordSectionProps {
  /** A quiet button beside the heading, for sections that open a form. */
  action?: ReactNode;
  children?: ReactNode;
  facts?: readonly RecordFact[];
  help?: string;
  title: string;
}

export function RecordFacts({ facts }: { facts: readonly RecordFact[] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-3.5">
      {facts.map((fact) => {
        const empty = fact.value === null || fact.value === undefined || fact.value === "";
        return (
          <div className={fact.wide ? "col-span-2 min-w-0" : "min-w-0"} key={fact.id}>
            <dt className="text-[length:var(--portal-meta-size)] text-brand-muted">{fact.label}</dt>
            <dd
              className={`mt-0.5 whitespace-pre-line break-words text-sm tabular-nums ${empty ? "text-brand-muted" : "text-brand-dark"}`}
            >
              {empty ? "Not set" : fact.value}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

export function SectionHeading({
  action,
  headingId,
  help,
  title,
}: {
  action?: ReactNode;
  headingId: string;
  help?: string;
  title: string;
}) {
  return (
    <div className="mb-3 flex min-h-9 items-center justify-between gap-4">
      <div className="min-w-0">
        <h3 className="font-heading font-semibold text-base text-brand-dark" id={headingId}>
          {title}
        </h3>
        {help ? (
          <p className="mt-0.5 text-[length:var(--portal-meta-size)] text-brand-muted">{help}</p>
        ) : null}
      </div>
      {action}
    </div>
  );
}

export function SectionFrame({ children, headingId }: { children: ReactNode; headingId: string }) {
  return (
    <section aria-labelledby={headingId} className="border-brand-border border-t py-6 last:pb-0">
      {children}
    </section>
  );
}

export function PlainContent({
  action,
  facts,
  headingId,
  help,
  title,
}: Omit<PlainRecordSectionProps, "children"> & { headingId: string }) {
  return (
    <>
      <SectionHeading action={action} headingId={headingId} help={help} title={title} />
      {facts ? <RecordFacts facts={facts} /> : null}
    </>
  );
}

/** One plain section: heading and facts. */
export function PlainRecordSection({ children, ...content }: PlainRecordSectionProps) {
  const headingId = useId();
  return (
    <SectionFrame headingId={headingId}>
      <PlainContent {...content} headingId={headingId} />
      {children}
    </SectionFrame>
  );
}
