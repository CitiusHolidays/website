"use client";

import { Check } from "lucide-react";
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
 * screens and down the left edge below that. Each stop is a card with the step's outcome.
 */
function ProcessStep({ index, isLast, step }) {
  return (
    <li className="grid grid-cols-[2.75rem_1fr] gap-x-4 xl:row-span-4 xl:grid-cols-1 xl:grid-rows-subgrid xl:gap-x-0">
      <div aria-hidden="true" className="flex flex-col items-center xl:mb-5 xl:flex-row">
        <span className="grid size-11 shrink-0 place-items-center rounded-full bg-citius-orange font-heading font-semibold text-base text-public-night shadow-[0_0_0_6px_#102a83]">
          {index + 1}
        </span>
        {isLast ? null : (
          <span className="w-0 flex-1 border-white/45 border-l-2 border-dashed xl:-mr-5 xl:h-0 xl:w-auto xl:border-t-2 xl:border-l-0" />
        )}
      </div>
      <div className={`${isLast ? "" : "pb-4"} xl:row-span-3 xl:grid xl:grid-rows-subgrid xl:pb-0`}>
        <article className="flex h-full flex-col rounded-[var(--radius-public-media)] bg-public-surface p-6 text-public-ink shadow-[0_18px_40px_rgb(4_12_48/0.28)] xl:row-span-3 xl:grid xl:grid-rows-subgrid xl:gap-0">
          <h3 className="font-heading font-semibold text-lg text-public-night leading-snug tracking-[-0.015em]">
            {step.title}
          </h3>
          <p className="mt-2 flex-1 text-pretty text-[0.9375rem] text-public-ink/78 leading-7">
            {step.body}
          </p>
          <p className="mt-5 flex items-start gap-2.5 border-public-ink/10 border-t pt-4 font-medium text-public-night text-sm leading-6">
            <span
              aria-hidden="true"
              className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-citius-green text-public-night"
            >
              <Check className="size-3.5" strokeWidth={2.75} />
            </span>
            {step.note}
          </p>
        </article>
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
            className="text-balance font-heading font-semibold text-[clamp(2rem,3.8vw,3.35rem)] text-white leading-[1.04] tracking-[-0.035em] lg:col-span-6"
            id="mice-process-title"
          >
            How it works
          </h2>
          <p className="max-w-[44ch] text-pretty text-base text-white/75 leading-7 lg:col-span-5 lg:col-start-8">
            One sales manager plans it with you, and a tour manager travels with every group.
          </p>
        </div>

        <ol className="mt-12 grid lg:mt-16 xl:grid-cols-5 xl:grid-rows-[auto_auto_1fr_auto] xl:gap-x-5 xl:gap-y-0">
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
