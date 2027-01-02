"use client";

import { ArrowLeft, ArrowRight } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import AnimatedSection from "@/components/layout/AnimatedSection";
import { useHydrationSafeReducedMotion } from "@/lib/useHydrationSafeReducedMotion";
import { cn } from "@/lib/utils";
import { FRAME, MICE_PAPER_TEXTURE } from "./miceContent";

export default function MiceExhibitionDeck({ items }) {
  const [activeIndex, setActiveIndex] = useState(0);
  const shouldReduceMotion = useHydrationSafeReducedMotion();
  const count = items.length;

  if (count === 0) {
    return null;
  }

  const prevIndex = (activeIndex - 1 + count) % count;
  const nextIndex = (activeIndex + 1) % count;
  const current = items[activeIndex];
  const prevItem = items[prevIndex];
  const nextItem = items[nextIndex];

  const stepPrev = () => setActiveIndex((idx) => (idx - 1 + count) % count);
  const stepNext = () => setActiveIndex((idx) => (idx + 1) % count);

  return (
    <AnimatedSection
      aria-labelledby="mice-exhibition-title"
      className="relative isolate overflow-x-clip border-public-ink/10 border-y bg-[#F3EEE4] py-20 text-public-ink lg:py-28"
    >
      <div
        aria-hidden="true"
        className={`${MICE_PAPER_TEXTURE} -z-10 opacity-50 [mask-image:radial-gradient(ellipse_90%_85%_at_50%_45%,black_25%,transparent_100%)]`}
      />

      <div className={FRAME}>
        <div className="flex flex-col justify-between gap-6 md:flex-row md:items-end">
          <div className="max-w-[38rem]">
            <h2
              className="text-balance font-heading font-semibold text-[clamp(min(2rem,12.6vw),3.8vw,3.35rem)] text-public-night leading-[1.04] tracking-[-0.035em]"
              id="mice-exhibition-title"
            >
              Past trips and events
            </h2>
            <p className="mt-4 max-w-[44ch] text-pretty text-base text-public-ink/75 leading-7">
              A few of the conferences, dealer meets, and reward trips we've run.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                aria-label="Show previous event photo"
                className="grid size-11 cursor-pointer place-items-center rounded-full border border-public-ink/18 bg-public-surface text-public-night shadow-xs transition-colors duration-200 fine-hover:hover:border-public-night focus-visible:outline-2 focus-visible:outline-public-orange-ink focus-visible:outline-offset-2 active:scale-[0.96]"
                onClick={stepPrev}
                type="button"
              >
                <ArrowLeft aria-hidden="true" className="size-4" />
              </button>
              <span className="min-w-12 text-center font-heading font-medium text-public-ink/75 text-sm tabular-nums">
                {activeIndex + 1} / {count}
              </span>
              <button
                aria-label="Show next event photo"
                className="grid size-11 cursor-pointer place-items-center rounded-full border border-public-ink/18 bg-public-surface text-public-night shadow-xs transition-colors duration-200 fine-hover:hover:border-public-night focus-visible:outline-2 focus-visible:outline-public-orange-ink focus-visible:outline-offset-2 active:scale-[0.96]"
                onClick={stepNext}
                type="button"
              >
                <ArrowRight aria-hidden="true" className="size-4" />
              </button>
            </div>

            <Link
              className="group inline-flex min-h-11 items-center gap-2 rounded-full border border-public-ink/18 bg-public-surface px-5 py-1 font-medium text-public-night text-sm shadow-xs transition-colors duration-200 fine-hover:hover:border-public-night focus-visible:outline-2 focus-visible:outline-public-orange-ink focus-visible:outline-offset-3"
              href="/gallery"
            >
              <span>See the full gallery</span>
              <ArrowRight
                aria-hidden="true"
                className="size-4 transition-transform duration-200 ease-out fine-hover:group-hover:translate-x-0.5 motion-reduce:transition-none"
              />
            </Link>
          </div>
        </div>

        {/* Daylight gallery perspective stage: matted centerpiece flanked by angled peeking prints */}
        <div className="mt-12 grid grid-cols-1 items-center gap-5 [perspective:1400px] lg:mt-14 lg:grid-cols-12">
          <button
            aria-label={`Show ${prevItem.location}`}
            className="group relative hidden aspect-[4/5] cursor-pointer overflow-hidden rounded-[var(--radius-public-media)] bg-public-surface p-2 opacity-65 shadow-md ring-1 ring-public-ink/10 transition-[opacity,transform] duration-500 ease-[cubic-bezier(0.23,1,0.32,1)] fine-hover:hover:opacity-95 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-public-orange-ink focus-visible:outline-offset-3 lg:col-span-2 lg:block"
            onClick={stepPrev}
            style={
              shouldReduceMotion
                ? undefined
                : { transform: "rotateY(14deg) scale(0.94)", transformOrigin: "right center" }
            }
            type="button"
          >
            <span className="relative block size-full overflow-hidden rounded-[calc(var(--radius-public-media)-0.5rem)]">
              <Image
                alt={prevItem.photo.alt}
                className={cn("object-cover", prevItem.objectPosition)}
                fill
                sizes="18vw"
                src={prevItem.photo.src}
              />
            </span>
          </button>

          <figure className="lg:col-span-8">
            <div className="public-media-edge overflow-hidden border border-public-ink/10 bg-public-surface p-[min(0.625rem,3.125vw)] sm:p-3.5">
              <div className="relative aspect-[16/10] overflow-hidden rounded-[calc(var(--radius-public-media)-0.5rem)] bg-public-ink/5">
                {items.map((item, idx) => (
                  <div
                    aria-hidden={idx !== activeIndex}
                    className={cn(
                      "absolute inset-0 transition-[opacity,transform] duration-500 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none",
                      idx === activeIndex
                        ? "z-10 scale-100 opacity-100"
                        : "pointer-events-none z-0 scale-[1.03] opacity-0"
                    )}
                    key={item.id}
                  >
                    <Image
                      alt={item.photo.alt}
                      className={cn("object-cover", item.objectPosition)}
                      fill
                      sizes="(max-width: 1023px) 100vw, 66vw"
                      src={item.photo.src}
                    />
                  </div>
                ))}
              </div>

              <figcaption className="flex flex-col justify-between gap-2 px-[min(0.5rem,2.5vw)] pt-4 pb-1 sm:flex-row sm:items-baseline">
                <div>
                  <p className="wrap-break-word font-heading font-semibold text-public-night text-xl tracking-[-0.02em]">
                    {current.location}
                  </p>
                  <p className="mt-1 text-pretty text-public-ink/75 text-sm leading-6">
                    {current.caption}
                  </p>
                </div>
                <span className="shrink-0 font-semibold text-public-orange-ink text-sm">
                  {current.scope}
                </span>
              </figcaption>
            </div>
          </figure>

          <button
            aria-label={`Show ${nextItem.location}`}
            className="group relative hidden aspect-[4/5] cursor-pointer overflow-hidden rounded-[var(--radius-public-media)] bg-public-surface p-2 opacity-65 shadow-md ring-1 ring-public-ink/10 transition-[opacity,transform] duration-500 ease-[cubic-bezier(0.23,1,0.32,1)] fine-hover:hover:opacity-95 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-public-orange-ink focus-visible:outline-offset-3 lg:col-span-2 lg:block"
            onClick={stepNext}
            style={
              shouldReduceMotion
                ? undefined
                : { transform: "rotateY(-14deg) scale(0.94)", transformOrigin: "left center" }
            }
            type="button"
          >
            <span className="relative block size-full overflow-hidden rounded-[calc(var(--radius-public-media)-0.5rem)]">
              <Image
                alt={nextItem.photo.alt}
                className={cn("object-cover", nextItem.objectPosition)}
                fill
                sizes="18vw"
                src={nextItem.photo.src}
              />
            </span>
          </button>
        </div>

        {/*
         * Direct jump filmstrip: two across on a phone and five above that, as long as a name's longest
         * word has room beside its photo. That room is measured in the text, so enlarged text gets fewer.
         */}
        <ul className="mt-8 grid grid-cols-[repeat(auto-fill,minmax(min(100%,max(9rem,50%_-_0.375rem)),1fr))] gap-3 sm:grid-cols-[repeat(auto-fill,minmax(max(9.75rem,20%_-_0.6rem),1fr))]">
          {items.map((item, idx) => {
            const isSelected = idx === activeIndex;
            return (
              <li key={item.id}>
                <button
                  aria-current={isSelected ? "true" : undefined}
                  className={cn(
                    "group flex w-full cursor-pointer items-center gap-3 rounded-xl border p-2 text-left transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-public-orange-ink focus-visible:outline-offset-2",
                    isSelected
                      ? "border-public-night bg-public-surface text-public-night shadow-sm"
                      : "border-public-ink/12 bg-public-surface/65 text-public-ink/70 fine-hover:hover:border-public-ink/30 fine-hover:hover:bg-public-surface fine-hover:hover:text-public-night"
                  )}
                  onClick={() => setActiveIndex(idx)}
                  type="button"
                >
                  <span className="relative block size-[min(2.75rem,13.75vw)] shrink-0 overflow-hidden rounded-lg bg-public-ink/5">
                    <Image
                      alt=""
                      className={cn("object-cover", item.objectPosition)}
                      fill
                      sizes="48px"
                      src={item.photo.src}
                    />
                  </span>
                  <span className="wrap-break-word min-w-0 flex-1 font-medium text-xs sm:text-sm">
                    {item.label}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </AnimatedSection>
  );
}
