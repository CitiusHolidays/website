"use client";

import Image from "next/image";
import { useState } from "react";
import AnimatedSection from "@/components/layout/AnimatedSection";
import PublicPlanningCta from "@/components/ui/PublicPlanningCta";
import PublicTrackRecord from "@/components/ui/PublicTrackRecord";
import { PUBLIC_APP_BLUE, PUBLIC_DOODLE_LAYER } from "@/components/ui/publicFrame";
import { MICE_PROPOSAL_CONTACT_HREF } from "@/lib/public/contactIntent";
import MiceExhibitionDeck from "./MiceExhibitionDeck";
import MiceFormatFilmstrip from "./MiceFormatFilmstrip";
import MiceHero from "./MiceHero";
import {
  BRIEF_INPUTS,
  FRAME,
  GUARANTEES,
  MICE_PAPER_TEXTURE,
  PROCESS_STEPS,
  PROGRAMME_FORMATS,
  selectMiceEditorialMedia,
} from "./miceContent";

/**
 * The five steps as a route: numbered stops joined by a dashed flight path, across the page on wide
 * screens and down the left edge below that. The words stand on the blue itself, and what each step
 * gives you closes it, on one shared line across the page.
 */
function ProcessStep({ index, isLast, step }) {
  return (
    <li className="grid grid-cols-[min(2.75rem,13.75vw)_minmax(0,1fr)] gap-x-[min(1.25rem,6.25vw)] sm:gap-x-7 xl:row-span-4 xl:grid-cols-1 xl:grid-rows-subgrid xl:gap-x-0">
      <div aria-hidden="true" className="flex flex-col items-center xl:mb-8 xl:flex-row">
        <span className="grid size-[min(2.75rem,13.75vw)] shrink-0 place-items-center rounded-full bg-citius-orange font-heading font-semibold text-base text-public-night">
          {index + 1}
        </span>
        {isLast ? null : (
          <span className="my-2 w-0 flex-1 border-white/45 border-l-2 border-dashed xl:mx-3 xl:my-0 xl:-mr-5 xl:h-0 xl:w-auto xl:border-t-2 xl:border-l-0" />
        )}
      </div>
      <div
        className={`${isLast ? "" : "pb-12"} pt-2 md:grid md:grid-cols-[13rem_minmax(0,1fr)] md:gap-x-8 xl:row-span-3 xl:grid-cols-1 xl:grid-rows-subgrid xl:pt-0 xl:pb-0`}
      >
        <h3 className="wrap-break-word text-balance font-heading font-semibold text-white text-xl leading-snug tracking-[-0.02em]">
          {step.title}
        </h3>
        <p className="mt-2.5 max-w-[56ch] text-pretty text-base text-white/80 leading-7 md:mt-0 xl:mt-3 xl:text-[0.9375rem]">
          {step.body}
        </p>
        <p className="mt-4 text-pretty font-semibold text-base text-white leading-6 md:col-start-2 xl:col-start-1 xl:mt-6 xl:border-white/25 xl:border-t xl:pt-4 xl:text-[0.9375rem]">
          {step.note}
        </p>
      </div>
    </li>
  );
}

function HowItWorks() {
  return (
    <AnimatedSection
      aria-labelledby="mice-process-title"
      className={`relative isolate overflow-hidden ${PUBLIC_APP_BLUE} py-20 text-white lg:py-28`}
    >
      <div aria-hidden="true" className={`${PUBLIC_DOODLE_LAYER} -z-10`} />
      <div aria-hidden="true" className={`${PUBLIC_DOODLE_LAYER} -z-10`} />
      <div className={FRAME}>
        <div className="grid gap-6 lg:grid-cols-12 lg:items-end">
          <h2
            className="text-balance font-heading font-semibold text-[clamp(min(2rem,12.6vw),3.8vw,3.35rem)] text-white leading-[1.04] tracking-[-0.035em] lg:col-span-6"
            id="mice-process-title"
          >
            How it works
          </h2>
          <p className="max-w-[44ch] text-pretty text-base text-white/75 leading-7 lg:col-span-5 lg:col-start-8">
            One sales manager plans it with you, and a tour manager travels with every group.
          </p>
        </div>

        <ol className="mt-12 grid lg:mt-16 xl:grid-cols-5 xl:grid-rows-[auto_auto_1fr_auto] xl:gap-x-8 xl:gap-y-0">
          {PROCESS_STEPS.map((step, index) => (
            <ProcessStep
              index={index}
              isLast={index === PROCESS_STEPS.length - 1}
              key={step.title}
              step={step}
            />
          ))}
        </ol>

        {/* Warm architectural linen & photo guarantees spread */}
        <div className="relative isolate mt-14 overflow-hidden rounded-[var(--radius-public-media)] border border-public-ink/10 bg-public-paper text-public-ink shadow-[0_20px_50px_rgb(15_23_42/0.06)] lg:mt-20">
          <div aria-hidden="true" className={`${MICE_PAPER_TEXTURE} -z-10 opacity-40`} />
          <div className="grid lg:grid-cols-12">
            <div className="relative min-h-[16rem] lg:col-span-5 lg:min-h-full">
              <Image
                alt="Packed corporate conference auditorium facing a wide illuminated keynote stage"
                className="object-cover"
                fill
                sizes="(max-width: 1023px) 100vw, 40vw"
                src="/gallery/mice.webp"
              />
            </div>

            <div className="p-8 sm:p-10 lg:col-span-7 lg:p-12">
              <h3 className="font-heading font-semibold text-2xl text-public-night tracking-[-0.025em] sm:text-3xl">
                What you can count on
              </h3>
              <ul className="mt-8 grid gap-x-8 gap-y-7 border-public-ink/12 border-t pt-8 sm:grid-cols-2">
                {GUARANTEES.map((item) => (
                  <li key={item.title}>
                    <h4 className="font-heading font-semibold text-base text-public-orange-ink">
                      {item.title}
                    </h4>
                    <p className="mt-2 text-pretty text-public-ink/78 text-sm leading-6">
                      {item.body}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </div>
    </AnimatedSection>
  );
}

export default function MicePageClient({ images = [] }) {
  const [activeFormatId, setActiveFormatId] = useState(PROGRAMME_FORMATS[0].id);
  const { exhibition } = selectMiceEditorialMedia(images);

  return (
    <div className="bg-public-paper text-public-ink">
      <MiceHero />
      <PublicTrackRecord
        id="mice-record"
        note="Our teams in Mumbai, Bengaluru, and Kolkata handle venues, flights, visas, hotels, and on-ground support for company trips in India and abroad."
      />
      <MiceFormatFilmstrip activeFormatId={activeFormatId} onSelectFormat={setActiveFormatId} />
      <MiceExhibitionDeck items={exhibition} />
      <HowItWorks />
      <PublicPlanningCta
        body="Tell us how many people are going, where you're thinking of travelling, and rough dates. Someone on our team reads every message and replies with next steps."
        cta="Request a proposal"
        details={BRIEF_INPUTS}
        href={MICE_PROPOSAL_CONTACT_HREF}
        title="Planning a company trip or event?"
      />
    </div>
  );
}
