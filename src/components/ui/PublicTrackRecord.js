"use client";

import { PUBLIC_COMPANY_STATS } from "@/data/publicCompanyFacts";
import AnimatedSection from "../layout/AnimatedSection";
import { PUBLIC_FRAME } from "./publicFrame";

const statValue = (label) =>
  PUBLIC_COMPANY_STATS.find((stat) => stat.label === label)?.value.toLocaleString("en-IN");

/**
 * The company record as one sentence: the figures carry ink, the words between them recede. A short
 * note sits beside it; each page says what the record means for its own reader.
 */
export default function PublicTrackRecord({ id, note }) {
  const titleId = `${id}-title`;
  return (
    <AnimatedSection
      aria-labelledby={titleId}
      className="bg-public-paper py-20 text-public-ink lg:py-24"
      id={id}
    >
      <div
        className={`${PUBLIC_FRAME} grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-end lg:gap-12`}
      >
        <h2
          className="wrap-break-word max-w-[24ch] text-balance font-heading font-semibold text-[clamp(min(1.85rem,13vw),3.6vw,3.2rem)] text-public-ink/42 leading-[1.1] tracking-[-0.03em] lg:col-span-8"
          id={titleId}
        >
          Over <span className="text-public-night">{statValue("Years in Business")} years</span>,
          we’ve taken{" "}
          <span className="text-public-night">{statValue("Travellers Served")} travellers</span> to{" "}
          <span className="text-public-night">{statValue("Global Destinations")} destinations</span>{" "}
          for <span className="text-citius-blue">{statValue("Corporate Partners")} companies</span>.
        </h2>

        <p className="max-w-[40ch] text-pretty border-public-ink/12 border-t pt-6 text-base text-public-ink/78 leading-7 lg:col-span-4 lg:border-t-0 lg:border-l lg:pt-0 lg:pb-1.5 lg:pl-8">
          {note}
        </p>
      </div>
    </AnimatedSection>
  );
}
