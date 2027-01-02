"use client";

import { ArrowRight } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import AnimatedSection from "@/components/layout/AnimatedSection";
import { heroSupportingLine } from "@/components/pilgrimage/trailDetail/trailArt";
import { PUBLIC_FRAME, PUBLIC_SECTION_TITLE } from "@/components/ui/publicFrame";

const isOnSale = (trail) => trail.status === "published";

/** A route people can travel on: its photograph across two thirds of the page, its facts beside it. */
function RouteRow({ trail }) {
  const supportingLine = heroSupportingLine(trail);
  return (
    <li>
      <Link
        className="group grid grid-cols-1 gap-6 rounded-[1.75rem] focus-visible:outline-2 focus-visible:outline-public-orange-ink focus-visible:outline-offset-8 lg:grid-cols-12 lg:gap-x-10"
        href={`/pilgrimage/${trail.slug}`}
      >
        <div className="relative aspect-2/1 overflow-hidden rounded-[1.75rem] lg:order-last lg:col-span-8 lg:aspect-11/5">
          <Image
            alt=""
            className="object-cover object-[50%_38%]"
            fill
            sizes="(max-width: 1023px) 100vw, 900px"
            src={trail.heroBackground.src}
          />
        </div>
        <div className="flex min-w-0 flex-col items-start lg:col-span-4">
          <h4 className="wrap-break-word max-w-full text-balance font-heading font-semibold text-2xl text-public-night leading-[1.12] tracking-[-0.025em] md:text-3xl">
            {trail.title}
          </h4>
          <p className="mt-3 text-pretty text-public-orange-ink text-sm leading-6">
            {trail.tagline}
          </p>
          {supportingLine ? (
            <p className="mt-3 max-w-[48ch] text-pretty text-base text-public-ink/78 leading-7">
              {supportingLine}
            </p>
          ) : null}
          <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 lg:mt-auto">
            <span className="inline-flex min-h-11 items-center gap-2 rounded-full bg-citius-blue px-5 font-semibold text-sm text-white transition-colors duration-200 fine-hover:group-hover:bg-[#2452a3]">
              View route
              <ArrowRight
                aria-hidden="true"
                className="size-4 transition-transform duration-200 fine-hover:group-hover:translate-x-0.5 motion-reduce:transition-none"
              />
            </span>
            {trail.season ? (
              <span className="font-medium text-public-night text-sm">{trail.season}</span>
            ) : null}
          </div>
        </div>
      </Link>
    </li>
  );
}

/**
 * A route that is not open yet: one line, the whole line a link. Its columns go by the room the text
 * has, so enlarged text stacks them instead of running them together.
 */
function RouteLine({ trail }) {
  return (
    <li className="@container border-public-ink/12 border-t last:border-b">
      <Link
        className="group grid @max-[16rem]:grid-cols-1 grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-6 gap-y-1 py-4 focus-visible:outline-2 focus-visible:outline-public-orange-ink focus-visible:outline-offset-2 md:@min-[34rem]:grid-cols-[13rem_minmax(0,1fr)_auto]"
        href={`/pilgrimage/${trail.slug}`}
      >
        <h4 className="font-heading font-semibold text-citius-blue text-lg tracking-[-0.015em] underline decoration-citius-blue/30 underline-offset-4 transition-colors duration-200 fine-hover:group-hover:decoration-citius-blue">
          {trail.title}
        </h4>
        <p className="@max-[16rem]:col-span-1 col-span-2 row-start-2 text-pretty text-public-ink/78 text-sm leading-6 md:@min-[34rem]:col-span-1 md:@min-[34rem]:col-start-2 md:@min-[34rem]:row-start-1">
          {trail.subtitle}
        </p>
        <span className="text-public-orange-ink text-sm md:@min-[34rem]:col-start-3 md:@min-[34rem]:row-start-1">
          Coming soon
        </span>
      </Link>
    </li>
  );
}

function RouteGroup({ group }) {
  const titleId = `trail-group-${group.id}`;
  const title = (
    <h3
      className="font-heading font-semibold text-lg text-public-night tracking-[-0.02em] lg:col-span-4"
      id={titleId}
    >
      {group.label}
    </h3>
  );
  if (group.trails.some(isOnSale)) {
    return (
      <section aria-labelledby={titleId}>
        {title}
        <ul className="mt-6 space-y-14 lg:mt-8">
          {group.trails.map((trail) => (
            <RouteRow key={trail.slug} trail={trail} />
          ))}
        </ul>
      </section>
    );
  }
  return (
    <section aria-labelledby={titleId} className="grid gap-x-10 gap-y-4 lg:grid-cols-12">
      {title}
      <ul className="lg:col-span-8">
        {group.trails.map((trail) => (
          <RouteLine key={trail.slug} trail={trail} />
        ))}
      </ul>
    </section>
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
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-end">
          <h2 className={`${PUBLIC_SECTION_TITLE} lg:col-span-6`} id="all-trails-title">
            All routes
          </h2>
          <p className="max-w-[48ch] text-pretty text-base text-public-ink/78 leading-7 lg:col-span-5 lg:col-start-8">
            Each route has its own page with the itinerary, photos, departure windows, and booking.
            The two Kailash programmes are open for enquiries, dates TBD; the others open soon.
          </p>
        </div>

        <div className="mt-12 space-y-16 lg:mt-16">
          {groups.map((group) => (
            <RouteGroup group={group} key={group.id} />
          ))}
        </div>
      </div>
    </AnimatedSection>
  );
}
