"use client";

import { ArrowRight } from "lucide-react";
import Link from "next/link";
import AnimatedSection from "@/components/layout/AnimatedSection";
import { PUBLIC_FRAME, PUBLIC_SECTION_TITLE } from "@/components/ui/publicFrame";

function TrailCard({ trail }) {
  const isComingSoon = trail.status === "comingSoon";
  return (
    <li className="flex">
      <Link
        className="group flex w-full flex-col rounded-[1.5rem] bg-public-surface p-6 shadow-[0_24px_50px_-32px_rgb(15_23_42/0.35)] ring-1 ring-public-ink/8 transition-[box-shadow,transform] duration-200 fine-hover:hover:-translate-y-0.5 fine-hover:hover:shadow-[0_30px_60px_-30px_rgb(15_23_42/0.45)] focus-visible:outline-2 focus-visible:outline-public-orange-ink focus-visible:outline-offset-4 motion-reduce:transition-none sm:p-7"
        href={`/pilgrimage/${trail.slug}`}
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h4 className="font-heading font-semibold text-public-night text-xl tracking-[-0.02em]">
            {trail.title}
          </h4>
          {trail.season ? (
            <span className="rounded-full bg-public-paper px-2.5 py-0.5 font-medium text-public-orange-ink text-sm ring-1 ring-public-orange-ink/25">
              {trail.season}
            </span>
          ) : null}
          {isComingSoon ? (
            <span className="rounded-full bg-public-paper px-2.5 py-0.5 font-medium text-public-orange-ink text-sm ring-1 ring-public-orange-ink/25">
              Coming soon
            </span>
          ) : null}
        </div>
        {trail.tagline ? (
          <p className="mt-1.5 text-public-orange-ink text-sm tabular-nums">{trail.tagline}</p>
        ) : null}
        {trail.subtitle ? (
          <p className="mt-3 flex-1 text-pretty text-public-ink/78 text-sm leading-6">
            {trail.subtitle}
          </p>
        ) : (
          <span className="flex-1" />
        )}
        <span className="mt-6 inline-flex items-center gap-2 self-start rounded-full bg-citius-blue px-4 py-2 font-semibold text-sm text-white transition-colors duration-200 fine-hover:group-hover:bg-[#2452a3]">
          View route
          <ArrowRight
            aria-hidden="true"
            className="size-4 transition-transform duration-200 fine-hover:group-hover:translate-x-0.5 motion-reduce:transition-none"
          />
        </span>
      </Link>
    </li>
  );
}

export default function SpiritualTrailsHub({ groups }) {
  return (
    <AnimatedSection
      aria-labelledby="all-trails-title"
      className="scroll-mt-20 bg-public-paper py-20 text-public-ink lg:py-26"
      id="all-trails"
    >
      <div className={PUBLIC_FRAME}>
        <div className="grid gap-6 lg:grid-cols-12 lg:items-end">
          <h2 className={`${PUBLIC_SECTION_TITLE} lg:col-span-6`} id="all-trails-title">
            All routes
          </h2>
          <p className="max-w-[48ch] text-pretty text-base text-public-ink/78 leading-7 lg:col-span-5 lg:col-start-8">
            Each route has its own page with the itinerary, photos, departure windows, and booking.
            The two Kailash programmes are open for enquiries, dates TBD; the others open soon.
          </p>
        </div>

        <div className="mt-12 space-y-14 lg:mt-16 lg:space-y-16">
          {groups.map((group) => (
            <section aria-labelledby={`trail-group-${group.id}`} key={group.id}>
              <h3
                className="font-heading font-semibold text-lg text-public-night tracking-[-0.02em]"
                id={`trail-group-${group.id}`}
              >
                {group.label}
              </h3>
              <ul className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                {group.trails.map((trail) => (
                  <TrailCard key={trail.slug} trail={trail} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </AnimatedSection>
  );
}
