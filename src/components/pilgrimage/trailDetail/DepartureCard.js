import { CalendarDays } from "lucide-react";
import Link from "next/link";
import { BANNER_CARD_PRIMARY, BANNER_CARD_SECONDARY } from "@/components/ui/PublicBannerCard";
import { PILGRIMAGE_CONTACT_HREFS } from "@/lib/public/contactIntent";
import { cn } from "@/lib/utils";

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

// The departure facts a yatri plans around. Placeholder values ("TBC") stay off the card.
const CARD_FACTS = [
  ["duration", "Duration"],
  ["route", "Route"],
  ["difficulty", "Difficulty"],
];

/**
 * The season the batches run in, read from the date lines as written ("June to September, dates TBD"):
 * the first and last month named. Null when the lines name no month.
 */
export function seasonFromBatches(batches) {
  const text = batches.flatMap((batch) => batch.dates ?? []).join(" ");
  const named = MONTHS.map((month, index) => ({ at: text.indexOf(month), index }))
    .filter((entry) => entry.at !== -1)
    .toSorted((a, b) => a.at - b.at);
  if (named.length === 0) {
    return null;
  }
  return { first: named[0].index, last: named.at(-1).index };
}

function MonthStrip({ season }) {
  return (
    <ol aria-hidden="true" className="mt-4 grid grid-cols-12 gap-0.5">
      {MONTHS.map((month, index) => {
        const inSeason = index >= season.first && index <= season.last;
        return (
          <li
            className={cn(
              "grid h-7 place-items-center rounded-md font-medium text-[0.7rem]",
              inSeason ? "bg-citius-orange text-public-night" : "bg-[#ece2cb] text-public-ink/55"
            )}
            key={month}
          >
            {month.charAt(0)}
          </li>
        );
      })}
    </ol>
  );
}

function cardFacts(quickFacts) {
  return CARD_FACTS.flatMap(([key, label]) => {
    const value = quickFacts?.[key];
    return value && value !== "TBC" ? [{ label, value }] : [];
  });
}

/**
 * The warm card that overlaps the hero picture's lower edge: the season, the date lines exactly as the
 * trail data writes them, the planning facts, and the two ways to book.
 */
export default function DepartureCard({ trail }) {
  const batches = trail.departures?.batches ?? [];
  const isComingSoon = trail.status === "comingSoon";
  const season = seasonFromBatches(batches);
  const facts = cardFacts(trail.quickFacts);

  return (
    <article
      aria-labelledby="trail-departures-title"
      className="public-enter w-full max-w-[22rem] rounded-[1.5rem] bg-[#f7f0e1] p-[min(1.25rem,6.25vw)] text-[0.9rem] text-public-ink shadow-[0_40px_90px_-30px_rgb(4_12_48/0.6)] ring-1 ring-[#e6d9bd] [--public-enter-delay:120ms] sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2
          className="flex min-w-0 flex-wrap items-center gap-2 font-heading font-semibold text-public-night text-xl tracking-[-0.02em]"
          id="trail-departures-title"
        >
          <CalendarDays aria-hidden="true" className="size-5 text-public-orange-ink" />
          Departures
        </h2>
        {isComingSoon ? (
          <span className="rounded-full bg-public-night px-2.5 py-1 font-medium text-white text-xs">
            Coming soon
          </span>
        ) : null}
      </div>

      {season ? <MonthStrip season={season} /> : null}

      {batches.length > 0 ? (
        batches.map((batch) => (
          <section className="mt-4" key={batch.name}>
            <h3 className="font-heading font-semibold text-base text-public-blue">{batch.name}</h3>
            <ul className="mt-1.5 space-y-1.5">
              {batch.dates.map((line) => (
                <li className="text-pretty text-public-ink/80 leading-snug" key={line}>
                  {line}
                </li>
              ))}
            </ul>
          </section>
        ))
      ) : (
        <p className="mt-4 text-pretty text-public-ink/80 leading-snug">
          Dates are not published yet. Register your interest and we will contact you first.
        </p>
      )}

      {facts.length > 0 ? (
        <dl className="mt-5 divide-y divide-[#e3d5b8] border-[#e3d5b8] border-y">
          {facts.map((fact) => (
            <div className="flex items-baseline justify-between gap-4 py-2.5" key={fact.label}>
              <dt className="shrink-0 text-public-muted">{fact.label}</dt>
              <dd className="text-pretty text-right font-medium text-public-night">{fact.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      <div className="mt-5 grid grid-cols-2 gap-2">
        <Link className={BANNER_CARD_PRIMARY} href={PILGRIMAGE_CONTACT_HREFS.enquiry}>
          {isComingSoon ? "Register interest" : "Get the brochure"}
        </Link>
        <Link className={BANNER_CARD_SECONDARY} href={PILGRIMAGE_CONTACT_HREFS.callback}>
          Request a call
        </Link>
      </div>
    </article>
  );
}
