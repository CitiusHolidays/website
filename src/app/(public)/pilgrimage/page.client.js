"use client";

import Link from "next/link";
import AnimatedSection from "@/components/layout/AnimatedSection";
import JourneyComparison from "@/components/pilgrimage/JourneyComparison";
import SacredSitesVisual from "@/components/pilgrimage/SacredSitesVisual";
import SpiritualHero from "@/components/pilgrimage/SpiritualHero";
import SpiritualTrailsHub from "@/components/pilgrimage/SpiritualTrailsHub";
import TestimonialsSection from "@/components/pilgrimage/TestimonialsSection";
import GalleryGridSmall from "@/components/ui/GalleryGridSmall";
import PublicPlanningCta from "@/components/ui/PublicPlanningCta";
import { PUBLIC_FRAME } from "@/components/ui/publicFrame";
import { PUBLIC_COMPANY_STATS } from "@/data/publicCompanyFacts";
import { getTrailsForHub, groupTrailsForHub } from "@/data/trails";
import { PILGRIMAGE_CONTACT_HREFS } from "@/lib/public/contactIntent";

const careCommitments = [
  {
    desc: "Rituals, stops, and pacing planned around traditional yatra practice.",
    title: "Tradition-led planning",
  },
  {
    desc: "Experienced guides, medical support, and acclimatization protocols at every step.",
    title: "Safety first",
  },
  {
    desc: "Quality accommodation, pure vegetarian meals, and coordinated ground transport.",
    title: "Comfort and care",
  },
  {
    desc: "Guides explain the history and significance of each site along the route.",
    title: "Site briefings",
  },
];

const yearsInBusiness = PUBLIC_COMPANY_STATS.find(
  (stat) => stat.label === "Years in Business"
)?.value;

const trustFacts = [
  {
    desc: `Yatra logistics and route planning from a company that has run group travel for ${yearsInBusiness} years.`,
    title: `${yearsInBusiness} years operating`,
  },
  {
    desc: "Emergency protocols, medical support, oxygen cylinders, and trained guides at every altitude.",
    title: "Safety protocols",
  },
  {
    desc: "Rituals performed in traditional form. Sites approached with guidance on local custom.",
    title: "Traditional practice",
  },
];

const YATRA_BRIEF = [
  "Who is travelling, and their ages",
  "The 14-day yatra or the aerial darshan",
  "The month you hope to travel",
];

function TrustSection() {
  return (
    <AnimatedSection
      aria-labelledby="trust-title"
      className="bg-public-night py-20 text-white lg:py-26"
    >
      <div className={PUBLIC_FRAME}>
        <h2
          className="font-heading font-semibold text-2xl tracking-[-0.02em] md:text-3xl"
          id="trust-title"
        >
          How we run a yatra
        </h2>

        {/* The record as one sentence, as on MICE: the figures carry the ink, the rest recedes. */}
        <div className="mt-8 grid gap-12 lg:mt-10 lg:grid-cols-12 lg:gap-x-10">
          <p className="max-w-[20ch] text-balance font-heading font-semibold text-[clamp(min(2.25rem,13.3vw),4.4vw,4.1rem)] text-white/60 leading-[1.06] tracking-[-0.035em] lg:col-span-8">
            We’ve served <span className="text-white sm:whitespace-nowrap">1000+ yatris</span> with
            a <span className="text-citius-orange">100% safety record</span>, and the full yatra
            takes <span className="text-white">14 days</span>.
          </p>
          <ul className="grid content-end gap-7 lg:col-span-4">
            {trustFacts.map((item) => (
              <li key={item.title}>
                <h3 className="font-heading font-semibold text-base text-white">{item.title}</h3>
                <p className="mt-1.5 max-w-[46ch] text-pretty text-sm text-white/70 leading-6">
                  {item.desc}
                </p>
              </li>
            ))}
          </ul>
        </div>

        <ul className="mt-14 grid gap-x-10 gap-y-8 border-white/15 border-t pt-10 sm:grid-cols-2 lg:mt-20 lg:grid-cols-4">
          {careCommitments.map((item) => (
            <li key={item.title}>
              <h3 className="font-heading font-semibold text-base text-white">{item.title}</h3>
              <p className="mt-2 text-pretty text-sm text-white/70 leading-6">{item.desc}</p>
            </li>
          ))}
        </ul>
      </div>
    </AnimatedSection>
  );
}

function GallerySection({ images }) {
  return (
    <AnimatedSection
      aria-labelledby="sacred-gallery-title"
      className="bg-public-night py-20 text-white lg:py-26"
    >
      <div className={PUBLIC_FRAME}>
        <div className="grid gap-6 lg:grid-cols-12 lg:items-end">
          <h2
            className="text-balance font-heading font-semibold text-[clamp(min(2rem,12.6vw),3.8vw,3.35rem)] leading-[1.04] tracking-[-0.035em] lg:col-span-6"
            id="sacred-gallery-title"
          >
            Photos from past yatras
          </h2>
          <p className="max-w-[44ch] text-pretty text-base text-white/70 leading-7 lg:col-span-5 lg:col-start-8">
            Prayer, rest stops, and the Himalayan route, from previous departures.
          </p>
        </div>
        <div className="gallery-light mt-12 lg:mt-16">
          <GalleryGridSmall images={images} />
        </div>
      </div>
    </AnimatedSection>
  );
}

export default function PilgrimagePageClient({ images }) {
  const hubGroups = groupTrailsForHub(getTrailsForHub());

  return (
    <div className="bg-public-paper">
      <SpiritualHero />

      <div className="scroll-mt-20" id="journey-details">
        <JourneyComparison />
      </div>

      <SacredSitesVisual />

      <SpiritualTrailsHub groups={hubGroups} />

      <TrustSection />

      <TestimonialsSection />

      <GallerySection images={images} />

      <PublicPlanningCta
        body="Talk to a yatra specialist about the 14-day route and the aerial darshan. We'll go through dates, inclusions, and the fitness each one needs."
        cta="Ask for the brochure"
        details={YATRA_BRIEF}
        href={PILGRIMAGE_CONTACT_HREFS.enquiry}
        title="Planning your yatra?"
      />

      {/* Sticky Mobile CTA. The footer makes room for it (globals.css). */}
      <div
        className="safe-area-bottom-bar fixed right-0 bottom-0 left-0 z-50 flex gap-3 border-white/10 border-t bg-public-night/95 pt-3 backdrop-blur-md md:hidden"
        data-phone-bar=""
      >
        <Link
          className="flex min-h-11 flex-1 items-center justify-center rounded-full border border-white/25 py-3 text-center font-medium text-sm text-white focus-visible:outline-2 focus-visible:outline-public-orange focus-visible:outline-offset-2"
          href={PILGRIMAGE_CONTACT_HREFS.callback}
        >
          Request Callback
        </Link>
        <Link
          className="flex min-h-11 flex-1 items-center justify-center rounded-full bg-public-orange py-3 text-center font-semibold text-public-night text-sm focus-visible:outline-2 focus-visible:outline-white focus-visible:outline-offset-2"
          href={PILGRIMAGE_CONTACT_HREFS.enquiry}
        >
          Enquire
        </Link>
      </div>
    </div>
  );
}
