import { Check } from "lucide-react";
import {
  PUBLIC_FRAME,
  PUBLIC_PAPER_TEXTURE,
  PUBLIC_SECTION_TITLE,
} from "@/components/ui/publicFrame";
import DepartureCard from "./DepartureCard";

// The card already carries duration, route, and difficulty; these are the rest of the quick facts.
const OVERVIEW_FACTS = [
  ["bestTime", "Best time"],
  ["maxAltitude", "Max altitude"],
  ["groupSize", "Group size"],
];

function overviewFacts(quickFacts) {
  return OVERVIEW_FACTS.flatMap(([key, label]) => {
    const value = quickFacts?.[key];
    return value && value !== "TBC" ? [{ label, value }] : [];
  });
}

function PromiseCard({ overview }) {
  if (!overview.promise?.length) {
    return null;
  }
  return (
    <aside
      aria-labelledby="trail-promise-title"
      className="mt-14 rounded-[1.75rem] bg-public-night p-7 text-white shadow-[0_36px_70px_-34px_rgb(4_12_48/0.7)] ring-1 ring-white/8 sm:p-9"
    >
      <h3
        className="font-heading font-semibold text-citius-orange text-xl tracking-[-0.02em]"
        id="trail-promise-title"
      >
        The Citius Promise
      </h3>
      <ul className="mt-6 grid gap-x-10 gap-y-3.5 md:grid-cols-2">
        {overview.promise.map((item) => (
          <li
            className="flex items-start gap-3 text-[0.95rem] text-white/82 leading-relaxed"
            key={item}
          >
            <Check
              aria-hidden="true"
              className="mt-1 size-4 shrink-0 text-citius-orange"
              strokeWidth={2.25}
            />
            <span>{item}</span>
          </li>
        ))}
      </ul>
      {overview.closing ? (
        <p className="mt-7 whitespace-pre-line border-white/12 border-t pt-6 font-heading text-lg text-white leading-snug">
          {overview.closing}
        </p>
      ) : null}
    </aside>
  );
}

/**
 * The departure card rises out of the hero picture on the left; the overview reads beside it on paper.
 */
export default function TrailOverview({ trail }) {
  const overview = trail.overview ?? {};
  const facts = overviewFacts(trail.quickFacts);

  return (
    <section
      aria-labelledby={overview.title ? "trail-overview-title" : undefined}
      className="relative isolate z-10 scroll-mt-20 pb-20 lg:pb-28"
      id="trail-overview"
    >
      <div
        aria-hidden="true"
        className={`${PUBLIC_PAPER_TEXTURE} -z-10 [mask-image:linear-gradient(to_bottom,black,transparent_80%)]`}
      />
      <div className={`${PUBLIC_FRAME} grid grid-cols-1 gap-12 lg:grid-cols-12 lg:gap-16`}>
        <div className="-mt-40 flex justify-center sm:-mt-52 lg:col-span-4 lg:justify-start">
          <div className="w-full max-w-[22rem] lg:sticky lg:top-28 lg:self-start">
            <DepartureCard trail={trail} />
          </div>
        </div>

        <div className="lg:col-span-8 lg:pt-16">
          {overview.title ? (
            <h2 className={PUBLIC_SECTION_TITLE} id="trail-overview-title">
              {overview.title}
            </h2>
          ) : null}
          <div className="mt-6 max-w-[62ch] space-y-5 text-lg text-public-ink/80 leading-relaxed">
            {(overview.intro ?? []).map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
          </div>
          {overview.privateGroupNote ? (
            <p className="mt-8 max-w-[52ch] text-pretty font-heading font-medium text-lg text-public-night leading-relaxed">
              {overview.privateGroupNote}
            </p>
          ) : null}
          {facts.length > 0 ? (
            <dl className="mt-10 grid max-w-3xl gap-x-8 border-public-ink/12 border-t sm:grid-cols-3">
              {facts.map((fact) => (
                <div
                  className="flex items-baseline justify-between gap-6 border-public-ink/10 border-b py-4 sm:block sm:border-b-0"
                  key={fact.label}
                >
                  <dt className="text-public-muted text-sm">{fact.label}</dt>
                  <dd className="text-pretty text-right font-heading font-medium text-public-night sm:mt-1 sm:text-left sm:text-lg">
                    {fact.value}
                  </dd>
                </div>
              ))}
            </dl>
          ) : null}
          {overview.quote ? (
            <blockquote className="mt-12 max-w-[32ch] text-balance font-heading font-medium text-2xl text-[#102a83] leading-snug md:text-3xl">
              &ldquo;{overview.quote}&rdquo;
            </blockquote>
          ) : null}
          <PromiseCard overview={overview} />
        </div>
      </div>
    </section>
  );
}
