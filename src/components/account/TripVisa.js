import { linkPieces, visaSource } from "@convex/lib/visaGuidance";
import { useId } from "react";
import { isTripOver } from "@/lib/account/arrivalPack";

/** The office's words, with its https addresses as links. */
function Words({ text }) {
  return linkPieces(text).map(({ at, href, text: words }) =>
    href ? (
      <a
        className="account-focus text-[var(--account-blue)] underline decoration-1 underline-offset-4"
        href={href}
        key={at}
        rel="noopener noreferrer"
        target="_blank"
      >
        {words}
      </a>
    ) : (
      words
    )
  );
}

function Row({ children, label }) {
  return (
    <div className="grid gap-x-8 gap-y-1.5 border-[var(--account-border)] border-b py-4 sm:grid-cols-[9.5rem_minmax(0,1fr)] sm:items-baseline">
      <dt className="text-[var(--account-muted)] text-sm">{label}</dt>
      <dd className="min-w-0 text-[var(--account-ink)] leading-relaxed [overflow-wrap:anywhere]">
        {children}
      </dd>
    </div>
  );
}

/** What the visa desk wrote for the trip's destination, the day it was checked, and who decides. */
function VisaPart({ visa }) {
  const headingId = useId();
  const { checkedOn, documents, forTravellersWith, howLong, notice, place, whereToApply } = visa;
  return (
    <section aria-labelledby={headingId} className="mt-12">
      <h4
        className="border-[var(--account-night)] border-b-2 pb-3 font-heading font-semibold text-2xl text-[var(--account-night)] leading-tight tracking-[-0.025em] [overflow-wrap:anywhere]"
        id={headingId}
      >
        Visa for {place}
      </h4>
      <dl>
        {forTravellersWith ? (
          <Row label="For travellers with">
            <Words text={forTravellersWith} />
          </Row>
        ) : null}
        {documents.length > 0 ? (
          <Row label="Documents">
            <ul className="list-disc space-y-1 pl-5">
              {[...new Set(documents)].map((document) => (
                <li key={document}>
                  <Words text={document} />
                </li>
              ))}
            </ul>
          </Row>
        ) : null}
        {howLong ? (
          <Row label="How long it takes">
            <Words text={howLong} />
          </Row>
        ) : null}
        {whereToApply ? (
          <Row label="Where to apply">
            <span className="whitespace-pre-line">
              <Words text={whereToApply} />
            </span>
          </Row>
        ) : null}
      </dl>
      <p className="mt-4 max-w-[42rem] text-pretty text-[var(--account-ink)] text-sm leading-relaxed">
        <strong className="font-semibold">{visaSource(checkedOn)}</strong> {notice}
      </p>
    </section>
  );
}

/** The trip's visa part, if its destination page has one. Once the trip is over nobody needs its papers. */
export function TripVisa({ referenceNow, trip }) {
  const { travelEndDate, travelStartDate, visa } = trip;
  const isOver = visa && (travelEndDate || travelStartDate) && isTripOver(trip, referenceNow);
  return visa && !isOver ? <VisaPart visa={visa} /> : null;
}
