"use client";

import AnimatedSection from "../layout/AnimatedSection";
import PublicContactCta from "./PublicContactCta";
import { PUBLIC_FRAME, PUBLIC_PAPER_TEXTURE } from "./publicFrame";

const DEFAULT_DETAILS = [
  "Approximate group size and departure cities",
  "Where you want to go, or a few places you're comparing",
  "Rough dates and what the trip is for",
];

/**
 * The standard closing call on public pages: one place to ask for a proposal, on warm paper with a
 * short list of what to include. Pages can retitle it; the defaults are the site-wide close.
 */
export default function PublicPlanningCta({
  body = "Tell us your dates, group size, and destination. We'll send a proposal within two business days.",
  cta = "Start Planning Now",
  details = DEFAULT_DETAILS,
  href = "/contact",
  title = "Planning a trip or event?",
}) {
  return (
    <AnimatedSection
      aria-labelledby="planning-cta-title"
      className="relative isolate overflow-hidden border-public-ink/10 border-t bg-[#F3EEE4] pt-20 pb-28 text-public-ink lg:pt-26 lg:pb-30"
    >
      <div
        aria-hidden="true"
        className={`${PUBLIC_PAPER_TEXTURE} -z-10 [mask-image:radial-gradient(ellipse_92%_85%_at_50%_50%,black_35%,transparent_100%)]`}
      />

      <div className={`${PUBLIC_FRAME} grid grid-cols-1 gap-12 lg:grid-cols-12 lg:items-start`}>
        <div className="lg:col-span-7">
          <h2
            className="wrap-break-word max-w-[16ch] text-balance font-heading font-semibold text-[clamp(min(2.25rem,13.3vw),4.8vw,4.1rem)] text-public-night leading-[1.03] tracking-[-0.035em]"
            id="planning-cta-title"
          >
            {title}
          </h2>
          <p className="mt-5 max-w-[44ch] text-pretty text-base text-public-ink/80 leading-7 sm:text-lg sm:leading-8">
            {body}
          </p>
          <PublicContactCta
            className="mt-8 border-public-night bg-public-night text-white shadow-md fine-hover:hover:border-public-blue fine-hover:hover:bg-public-blue"
            href={href}
            tone="glass"
          >
            {cta}
          </PublicContactCta>
        </div>

        {details.length > 0 ? (
          <div className="border-public-ink/15 border-t pt-8 lg:col-span-4 lg:col-start-9 lg:mt-3 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-10">
            <h3 className="font-heading font-semibold text-base text-public-night">
              Helpful details to include
            </h3>
            <ul className="mt-4 grid grid-cols-1 gap-3.5">
              {details.map((item) => (
                <li
                  className="flex items-start gap-3 text-public-ink/80 text-sm leading-6"
                  key={item}
                >
                  <span
                    aria-hidden="true"
                    className="mt-2.5 size-1.5 shrink-0 rounded-full bg-public-orange-ink"
                  />
                  <span className="wrap-break-word min-w-0">{item}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </AnimatedSection>
  );
}
