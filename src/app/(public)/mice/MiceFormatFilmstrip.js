"use client";

import { ArrowUpRight } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useRef } from "react";
import AnimatedSection from "@/components/layout/AnimatedSection";
import { MICE_PROPOSAL_CONTACT_HREF } from "@/lib/public/contactIntent";
import { cn } from "@/lib/utils";
import { FRAME, MICE_PAPER_TEXTURE, PROGRAMME_FORMATS } from "./miceContent";

export default function MiceFormatFilmstrip({ activeFormatId, onSelectFormat }) {
  const buttonRefs = useRef([]);
  const activeIndex = Math.max(
    0,
    PROGRAMME_FORMATS.findIndex((item) => item.id === activeFormatId)
  );
  const current = PROGRAMME_FORMATS[activeIndex] ?? PROGRAMME_FORMATS[0];

  const handleKeyDown = (event, index) => {
    const count = PROGRAMME_FORMATS.length;
    let nextIndex = null;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextIndex = (index + 1) % count;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextIndex = (index - 1 + count) % count;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = count - 1;
    }
    if (nextIndex === null) {
      return;
    }
    event.preventDefault();
    onSelectFormat(PROGRAMME_FORMATS[nextIndex].id);
    buttonRefs.current[nextIndex]?.focus();
  };

  return (
    <AnimatedSection
      aria-labelledby="mice-formats-title"
      className="relative isolate scroll-mt-24 overflow-hidden bg-public-paper py-20 text-public-ink lg:py-26"
      id="mice-formats"
    >
      <div
        aria-hidden="true"
        className={`${MICE_PAPER_TEXTURE} -z-10 opacity-45 [mask-image:linear-gradient(to_bottom,transparent,black_28%,black_72%,transparent)]`}
      />

      <div className={`${FRAME} @container`}>
        <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
          <h2
            className="text-balance font-heading font-semibold text-[clamp(min(2rem,12.6vw),3.8vw,3.35rem)] text-public-night leading-[1.04] tracking-[-0.035em]"
            id="mice-formats-title"
          >
            What we plan
          </h2>
          <p className="max-w-[38ch] text-pretty text-base text-public-ink/75 leading-7">
            Pick an event type to see what we handle.
          </p>
        </div>

        {/*
         * Desktop filmstrip. Panels grow 3.4 : 0.85 : 0.85 : 0.85 across three 0.75rem gaps, so each
         * panel's content is laid out at its settled width from the first frame (container query
         * units) and the panel's overflow clips it while the width animates. Text never reflows
         * mid-transition; the open panel's copy fades in once the card has mostly opened.
         * Enlarged text needs more room than the strip has (58rem, measured in that text), and then
         * the pills and the card below stand in for it on a wide screen too.
         */}
        <div
          aria-label="MICE event types"
          className="@container mt-10 hidden h-[36rem] gap-3 lg:@min-[58rem]:flex"
          role="tablist"
        >
          {PROGRAMME_FORMATS.map((format, index) => {
            const isActive = format.id === current.id;
            return (
              <div
                className={cn(
                  "group relative isolate flex min-w-0 overflow-hidden rounded-[var(--radius-public-media)] bg-public-night text-white shadow-[0_20px_50px_rgb(15_23_42/0.12)] transition-[flex-grow] duration-500 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none",
                  isActive ? "flex-[3.4]" : "flex-[0.85]"
                )}
                key={format.id}
              >
                <Image
                  alt={format.image.alt}
                  className={cn(
                    "-z-20 object-cover transition-transform duration-700 ease-out motion-reduce:transition-none",
                    isActive ? "scale-100" : "scale-105 fine-hover:group-hover:scale-100"
                  )}
                  fill
                  sizes={isActive ? "55vw" : "18vw"}
                  src={format.image.src}
                />
                <div
                  aria-hidden="true"
                  className={cn(
                    "absolute inset-0 -z-10 transition-opacity duration-500",
                    isActive
                      ? "bg-linear-to-t from-public-night/95 via-48% via-public-night/52 to-public-night/45"
                      : "bg-linear-to-t from-public-night/88 via-public-night/45 to-public-night/40 fine-hover:group-hover:via-public-night/35"
                  )}
                />

                {isActive ? (
                  <div
                    aria-labelledby={`filmstrip-tab-${format.id}`}
                    className="flex h-full w-[calc((100cqw-2.25rem)*3.4/5.95)] shrink-0 flex-col justify-between p-8 motion-safe:animate-[public-enter_320ms_cubic-bezier(0.23,1,0.32,1)_220ms_backwards] xl:p-10"
                    role="tabpanel"
                  >
                    <div className="flex items-start justify-between gap-4">
                      <button
                        aria-selected
                        className="cursor-default text-left font-heading font-semibold text-3xl text-white tracking-[-0.03em] focus-visible:outline-2 focus-visible:outline-public-orange focus-visible:outline-offset-4 xl:text-4xl"
                        id={`filmstrip-tab-${format.id}`}
                        onKeyDown={(event) => handleKeyDown(event, index)}
                        ref={(node) => {
                          buttonRefs.current[index] = node;
                        }}
                        role="tab"
                        tabIndex={0}
                        type="button"
                      >
                        {format.title}
                      </button>
                    </div>

                    <div className="grid gap-6 border-white/15 border-t pt-6 xl:grid-cols-12 xl:items-end">
                      <div className="xl:col-span-7">
                        <p className="max-w-[44ch] text-pretty text-base text-white/88 leading-7">
                          {format.body}
                        </p>
                        <ul className="mt-4 grid gap-1.5 text-sm text-white/80 leading-6">
                          {format.deliverables.map((item) => (
                            <li className="flex items-start gap-2.5" key={item}>
                              <span
                                aria-hidden="true"
                                className="mt-2.5 size-1 shrink-0 rounded-full bg-public-orange"
                              />
                              <span>{item}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                      <div className="xl:col-span-5 xl:justify-self-end">
                        <Link
                          className="group/link inline-flex min-h-11 items-center gap-2 rounded-full bg-white px-5 font-semibold text-public-night text-sm transition-colors duration-200 fine-hover:hover:bg-public-paper focus-visible:outline-2 focus-visible:outline-public-orange focus-visible:outline-offset-3"
                          href={MICE_PROPOSAL_CONTACT_HREF}
                        >
                          <span>{format.actionLabel}</span>
                          <ArrowUpRight
                            aria-hidden="true"
                            className="size-4 transition-transform duration-200 ease-out fine-hover:group-hover/link:translate-x-0.5 fine-hover:group-hover/link:-translate-y-0.5 motion-reduce:transition-none"
                          />
                        </Link>
                      </div>
                    </div>
                  </div>
                ) : (
                  <button
                    aria-selected={false}
                    className="flex h-full w-full cursor-pointer flex-col justify-end p-6 text-left focus-visible:outline-2 focus-visible:outline-public-orange focus-visible:-outline-offset-4"
                    id={`filmstrip-tab-${format.id}`}
                    onClick={() => onSelectFormat(format.id)}
                    onKeyDown={(event) => handleKeyDown(event, index)}
                    ref={(node) => {
                      buttonRefs.current[index] = node;
                    }}
                    role="tab"
                    tabIndex={-1}
                    type="button"
                  >
                    <div className="w-[calc((100cqw-2.25rem)*0.85/5.95-3rem)]">
                      <span className="block font-heading font-semibold text-2xl text-white tracking-[-0.025em]">
                        {format.title}
                      </span>
                      <span className="mt-1.5 line-clamp-2 block text-white/80 text-xs leading-5">
                        {format.summary}
                      </span>
                    </div>
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {/* Mobile / tablet: tactile pill selector + bright framed editorial card */}
        <div className="mt-8 lg:@min-[58rem]:hidden">
          <div aria-label="MICE event types" className="flex flex-wrap gap-2" role="tablist">
            {PROGRAMME_FORMATS.map((format) => {
              const isActive = format.id === current.id;
              return (
                <button
                  aria-selected={isActive}
                  className={cn(
                    "min-h-11 cursor-pointer rounded-full border px-4 font-medium text-sm transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-public-orange-ink focus-visible:outline-offset-2",
                    isActive
                      ? "border-public-night bg-public-night text-white"
                      : "border-public-ink/15 bg-public-surface text-public-ink/75"
                  )}
                  key={format.id}
                  onClick={() => onSelectFormat(format.id)}
                  role="tab"
                  type="button"
                >
                  {format.title}
                </button>
              );
            })}
          </div>

          <div className="public-media-edge mt-5 overflow-hidden border border-public-ink/10 bg-public-surface text-public-ink">
            <div className="relative aspect-[16/10] w-full">
              <Image
                alt={current.image.alt}
                className="object-cover"
                fill
                sizes="100vw"
                src={current.image.src}
              />
            </div>
            <div className="p-[min(1.5rem,7.5vw)]">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="wrap-break-word min-w-0 font-heading font-semibold text-2xl text-public-night tracking-[-0.02em]">
                  {current.title}
                </h3>
              </div>
              <p className="mt-3 text-pretty text-base text-public-ink/78 leading-7">
                {current.body}
              </p>
              <ul className="mt-4 grid gap-2 text-public-ink/80 text-sm leading-6">
                {current.deliverables.map((item) => (
                  <li className="flex items-start gap-2.5" key={item}>
                    <span
                      aria-hidden="true"
                      className="mt-2.5 size-1 shrink-0 rounded-full bg-public-orange-ink"
                    />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
              <Link
                className="mt-6 inline-flex min-h-11 max-w-full items-center gap-[min(0.5rem,2.5vw)] rounded-full bg-public-night px-[min(1.25rem,6.25vw)] py-1 font-semibold text-sm text-white"
                href={MICE_PROPOSAL_CONTACT_HREF}
              >
                <span className="wrap-break-word min-w-0">{current.actionLabel}</span>
                <ArrowUpRight aria-hidden="true" className="size-[min(1rem,5vw)] shrink-0" />
              </Link>
            </div>
          </div>
        </div>
      </div>
    </AnimatedSection>
  );
}
