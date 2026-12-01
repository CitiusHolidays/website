"use client";

import { MapPin } from "lucide-react";
import Image from "next/image";
import AnimatedSection from "@/components/layout/AnimatedSection";
import { PUBLIC_APP_BLUE, PUBLIC_DOODLE_LAYER, PUBLIC_FRAME } from "@/components/ui/publicFrame";
import { cn } from "@/lib/utils";
import { sacredSites } from "../../data/trails";

/** One stop as a paper postcard: the photograph, a pin on the seam, then the reason it matters. */
function SacredSiteStop({ site }) {
  const img = site.image;

  return (
    <li className="flex">
      <article
        aria-labelledby={`sacred-site-${site.id}`}
        className="flex w-full flex-col overflow-hidden rounded-[1.75rem] bg-public-surface text-public-ink shadow-[0_36px_70px_-34px_rgb(4_12_48/0.7)]"
      >
        <div className="relative aspect-[16/10] overflow-hidden bg-public-night">
          {img?.src ? (
            <Image
              alt={img.alt || site.name}
              className="object-cover"
              fill
              sizes="(max-width: 767px) 100vw, (max-width: 1023px) 50vw, 420px"
              src={img.src}
            />
          ) : null}
        </div>
        <div className="relative flex flex-1 flex-col px-6 pt-9 pb-7 sm:px-7">
          <span
            aria-hidden="true"
            className="absolute -top-6 left-6 grid size-12 place-items-center rounded-full bg-citius-orange ring-4 ring-public-surface sm:left-7"
          >
            <MapPin className="size-5 text-public-night" strokeWidth={2} />
          </span>
          <h3
            className="font-heading font-semibold text-2xl text-public-night tracking-[-0.025em]"
            id={`sacred-site-${site.id}`}
          >
            {site.name}
          </h3>
          <p className="mt-1.5 font-medium text-public-orange-ink text-sm tabular-nums">
            {site.location} • {site.elevation}
          </p>
          <p className="mt-4 text-pretty font-medium text-base text-public-ink leading-7">
            {site.significance}
          </p>
          <p className="mt-3 text-pretty text-public-ink/72 text-sm leading-6">
            {site.description}
          </p>
        </div>
      </article>
    </li>
  );
}

export default function SacredSitesVisual({ className }) {
  return (
    <AnimatedSection
      aria-labelledby="sacred-sites-title"
      className={cn(
        `relative isolate overflow-hidden ${PUBLIC_APP_BLUE} py-20 text-white lg:py-26`,
        className
      )}
    >
      <div aria-hidden="true" className={`${PUBLIC_DOODLE_LAYER} -z-10 opacity-60`} />
      <div className={PUBLIC_FRAME}>
        <div className="grid gap-6 lg:grid-cols-12 lg:items-end">
          <h2
            className="text-balance font-heading font-semibold text-[clamp(2rem,3.8vw,3.35rem)] leading-[1.04] tracking-[-0.035em] lg:col-span-6"
            id="sacred-sites-title"
          >
            Stops along the yatra
          </h2>
          <p className="max-w-[48ch] text-pretty text-base text-white/75 leading-7 lg:col-span-5 lg:col-start-8">
            The main stops on the Kailash Mansarovar route, and why each one matters.
          </p>
        </div>

        <ul className="mt-14 grid gap-x-6 gap-y-10 md:grid-cols-2 lg:mt-18 lg:grid-cols-3">
          {sacredSites.map((site) => (
            <SacredSiteStop key={site.id} site={site} />
          ))}
        </ul>
      </div>
    </AnimatedSection>
  );
}
