"use client";

import { ArrowRight, MountainSnow, Plane } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import AnimatedSection from "@/components/layout/AnimatedSection";
import { BANNER_CARD_PRIMARY, BANNER_CARD_SECONDARY } from "@/components/ui/PublicBannerCard";
import {
  PUBLIC_FRAME,
  PUBLIC_PAPER_TEXTURE,
  PUBLIC_SECTION_TITLE,
} from "@/components/ui/publicFrame";
import { programmesOnSale } from "@/data/trails/programmes";
import { PILGRIMAGE_CONTACT_HREFS } from "@/lib/public/contactIntent";
import { cn } from "@/lib/utils";

const PROGRAMMES = programmesOnSale();
const banner = (programme) =>
  programme.isAerial
    ? "/images/pilgrimage/route-aerial.webp"
    : "/images/pilgrimage/route-yatra.webp";
const iconOf = (programme) => (programme.isAerial ? Plane : MountainSnow);
const NOT_STATED = "Ask us";

function Actions({ programme }) {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <Link className={BANNER_CARD_PRIMARY} href={programme.href}>
        View itinerary
        <ArrowRight aria-hidden="true" className="size-4" />
        <span className="sr-only">for the {programme.title}</span>
      </Link>
      <Link className={BANNER_CARD_SECONDARY} href={PILGRIMAGE_CONTACT_HREFS.enquiry}>
        Ask about it
        <span className="sr-only">: {programme.title}</span>
      </Link>
    </div>
  );
}

/** One dark table with the pictures as its heads. A phone keeps both programmes side by side too. */
function ComparisonTable() {
  const [first] = PROGRAMMES;
  return (
    <div className="mt-12 overflow-hidden rounded-[1.75rem] bg-public-night text-white shadow-[0_36px_70px_-34px_rgb(4_12_48/0.55)] ring-1 ring-white/8 lg:mt-16">
      <table className="w-full table-fixed border-collapse text-left">
        <caption className="sr-only">
          {PROGRAMMES.map(({ title }) => title).join(" compared with ")}
        </caption>
        <thead>
          <tr className="align-top">
            <td className="hidden w-[20%] lg:table-cell" />
            {PROGRAMMES.map((programme) => {
              const Icon = iconOf(programme);
              return (
                <th className="p-0 font-normal" key={programme.slug} scope="col">
                  <span className="relative block h-28 sm:h-44">
                    <Image
                      alt=""
                      className="object-cover"
                      fill
                      sizes="(max-width: 1023px) 50vw, 540px"
                      src={banner(programme)}
                    />
                    <span className="absolute -bottom-5 left-4 grid size-11 place-items-center rounded-full bg-citius-orange ring-4 ring-public-night sm:left-6">
                      <Icon aria-hidden="true" className="size-5 text-public-night" />
                    </span>
                  </span>
                  <span className="block px-4 pt-9 pb-5 font-heading font-semibold text-base leading-snug tracking-[-0.02em] sm:px-6 sm:text-2xl">
                    {programme.title}
                  </span>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {first.facts.map(({ label }, row) => (
            <tr className="border-white/10 border-t align-top" key={label}>
              <th
                className="hidden px-6 py-4.5 font-medium text-sm text-white/60 lg:table-cell"
                scope="row"
              >
                {label}
              </th>
              {PROGRAMMES.map((programme) => (
                <td className="px-4 py-4 sm:px-6 sm:py-4.5" key={programme.slug}>
                  <span className="mb-1 block text-white/60 text-xs lg:hidden">{label}</span>
                  <span className="text-pretty font-medium text-sm leading-6 sm:text-base">
                    {programme.facts[row].value ?? NOT_STATED}
                  </span>
                </td>
              ))}
            </tr>
          ))}
          <tr className="border-white/10 border-t">
            <td className="hidden lg:table-cell" />
            {PROGRAMMES.map((programme) => (
              <td className="p-3 sm:p-6" key={programme.slug}>
                <Actions programme={programme} />
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

export default function JourneyComparison({ className }) {
  return (
    <AnimatedSection
      aria-labelledby="journey-comparison-title"
      className={cn(
        "relative isolate overflow-hidden bg-public-paper py-20 text-public-ink lg:py-26",
        className
      )}
    >
      <div
        aria-hidden="true"
        className={`${PUBLIC_PAPER_TEXTURE} -z-10 [mask-image:linear-gradient(to_bottom,transparent,black_20%,black_70%,transparent)]`}
      />
      <div className={PUBLIC_FRAME}>
        <div className="grid gap-6 lg:grid-cols-12 lg:items-end">
          <h2 className={`${PUBLIC_SECTION_TITLE} lg:col-span-6`} id="journey-comparison-title">
            How the two compare
          </h2>
          <p className="max-w-[48ch] text-pretty text-base text-public-ink/78 leading-7 lg:col-span-5 lg:col-start-8">
            Both reach Mount Kailash and Lake Mansarovar. The difference is how many days you have,
            how much walking you can do, and how you travel. The mountain itself is never climbed;
            it is approached on foot or seen from the air.
          </p>
        </div>
        <ComparisonTable />
      </div>
    </AnimatedSection>
  );
}
