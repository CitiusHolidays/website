"use client";

import { m, useScroll } from "motion/react";
import Image from "next/image";
import { useRef } from "react";
import { PUBLIC_APP_BLUE, PUBLIC_DOODLE_LAYER, PUBLIC_FRAME } from "@/components/ui/publicFrame";
import { useHydrationSafeReducedMotion } from "@/lib/useHydrationSafeReducedMotion";

/**
 * The window opens as the page scrolls. The photograph's box is laid out at its widest (nearly
 * edge to edge); a clip-path insets it to the framed size the page opens on, and scroll progress
 * (`--reveal`, 0 to 1) eases the inset and the corner radius away while the picture settles from a
 * slight zoom. Without script or with reduced motion `--reveal` stays 0: the framed photograph.
 */
const PHOTO_WINDOW_STYLE = {
  clipPath:
    "inset(calc((1 - var(--reveal, 0)) * var(--reveal-inset)) round calc(var(--reveal-r0) - var(--reveal, 0) * (var(--reveal-r0) - var(--reveal-r1))))",
};

const PHOTO_SETTLE_STYLE = {
  transform: "scale(calc(1.06 - var(--reveal, 0) * 0.06))",
};

/**
 * Citius blue under the travel doodles, with the team photograph set across the blue's lower edge
 * so the people sit half on the blue and half on the paper below.
 */
export default function AboutHero() {
  const sectionRef = useRef(null);
  const shouldReduceMotion = useHydrationSafeReducedMotion();
  // From the top of the page until the whole photograph is on screen (its lower edge reaches the
  // bottom of the viewport), so it is fully open while you can see all of it.
  const { scrollYProgress } = useScroll({ offset: ["start start", "end end"], target: sectionRef });

  return (
    <section
      aria-labelledby="about-title"
      className="relative isolate bg-public-paper"
      ref={sectionRef}
    >
      <div
        aria-hidden="true"
        className={`absolute inset-x-0 top-0 bottom-[clamp(5rem,15vw,13rem)] -z-10 overflow-hidden ${PUBLIC_APP_BLUE}`}
      >
        <div className={PUBLIC_DOODLE_LAYER} />
        <div className={PUBLIC_DOODLE_LAYER} />
      </div>

      <div className={`${PUBLIC_FRAME} pt-28 text-center text-white sm:pt-36 lg:pt-40`}>
        <h1
          className="public-enter mx-auto max-w-[22ch] text-balance font-heading font-medium text-[clamp(min(2.1rem,19.3vw),4.2vw,3.6rem)] leading-[1.08] tracking-[-0.03em]"
          id="about-title"
        >
          <span className="block">About Citius Holidays</span>
          <span className="block text-white/75">One team, three offices.</span>
        </h1>
        <p className="public-enter mx-auto mt-5 max-w-[50ch] text-pretty text-base text-white/80 leading-7 [--public-enter-delay:80ms] sm:text-lg sm:leading-8">
          Our team handles MICE programmes, corporate travel, and leisure routes across India and
          abroad, with offices in Mumbai, Kolkata, and Bengaluru.
        </p>
      </div>

      <div className="mx-auto mt-9 w-full max-w-[110rem] px-3 sm:mt-7 sm:px-4 lg:mt-4">
        <m.figure
          className="public-enter relative aspect-[3/2] overflow-hidden bg-[#10295a] [--public-enter-delay:120ms] [--reveal-inset:4%] [--reveal-r0:1.25rem] [--reveal-r1:0.75rem] sm:aspect-[16/9] lg:aspect-[2/1] sm:[--reveal-inset:5%] sm:[--reveal-r0:1.75rem] sm:[--reveal-r1:1rem] lg:[--reveal-inset:7%]"
          style={
            shouldReduceMotion
              ? PHOTO_WINDOW_STYLE
              : { ...PHOTO_WINDOW_STYLE, "--reveal": scrollYProgress }
          }
        >
          <div className="absolute inset-0" style={PHOTO_SETTLE_STYLE}>
            <Image
              alt="The Citius Holidays team in matching Citius shirts, together on one stage"
              className="origin-[50%_58%] scale-[1.15] object-cover object-[center_58%] sm:scale-100"
              fill
              priority
              sizes="(max-width: 1759px) 100vw, 1760px"
              src="/gallery/aboutus.webp"
            />
          </div>
        </m.figure>
      </div>
    </section>
  );
}
