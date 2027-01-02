import CitiusPlane from "@/components/ui/CitiusPlane";
import PublicContactCta from "@/components/ui/PublicContactCta";

import {
  PUBLIC_DOODLE_LAYER as DOODLE_LAYER,
  PUBLIC_FRAME as FRAME,
  PUBLIC_APP_BLUE,
} from "@/components/ui/publicFrame";

/**
 * The services hero: the customer app's launch screen, opened up. Citius blue under the
 * footer's travel doodles; the logo's two planes reach in from the edges towards an open passport,
 * the way two hands reach for a book. The stamps press on once the planes arrive. No stamp names a
 * place, so the art makes no claim about a real trip.
 */

/** Ink colours: the logo's orange, green and lime pressed onto paper, plus the Citius blue. */
const INK = {
  blue: "#1a4387",
  green: "#4f9a2e",
  lime: "#8db31a",
  orange: "#e8731c",
};

/** Dashes that read as stamped lettering at this size without spelling a word. */
const LETTERING = "2.4 1 1.2 1 1.8 1 2.6 1 1.2 1 2 2.2";

/** The two pages curve down into the spine, as an open book's do. Square at the spine, round outside. */
const LEFT_PAGE = "M100 8C78 4 30 4 11 5Q6 5 6 10L6 123Q6 127 11 127C30 126.5 78 126.5 100 129.5Z";
const RIGHT_PAGE =
  "M100 8C122 4 170 4 189 5Q194 5 194 10L194 123Q194 127 189 127C170 126.5 122 126.5 100 129.5Z";

/**
 * An open passport: a Citius blue cover showing evenly around two cream pages, the page block's
 * edges below them, a soft crease at the spine and four rubber stamps, two to a page. Each stamp
 * has a double border, lettering ticks and speckled ink, so it reads as a stamp, not a button.
 */
function Passport() {
  return (
    <svg
      aria-hidden="true"
      className="block h-auto w-full overflow-visible drop-shadow-[0_28px_36px_rgb(4_12_48/0.55)]"
      focusable="false"
      viewBox="0 0 200 138"
    >
      <defs>
        <linearGradient id="passport-gutter" x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stopColor="#8a7350" stopOpacity="0" />
          <stop offset="0.42" stopColor="#8a7350" stopOpacity="0.16" />
          <stop offset="0.5" stopColor="#6e5a3c" stopOpacity="0.3" />
          <stop offset="0.58" stopColor="#8a7350" stopOpacity="0.16" />
          <stop offset="1" stopColor="#8a7350" stopOpacity="0" />
        </linearGradient>
        <pattern height="6" id="passport-print" patternUnits="userSpaceOnUse" width="12">
          <path d="M0 3Q3 0.6 6 3T12 3" fill="none" stroke="#efe8d8" strokeWidth="0.45" />
        </pattern>
        <pattern height="7" id="passport-wear" patternUnits="userSpaceOnUse" width="9">
          <circle cx="1.5" cy="1.2" r="0.45" />
          <circle cx="6.2" cy="3.1" r="0.35" />
          <circle cx="3.4" cy="5.6" r="0.5" />
          <circle cx="8" cy="6.2" r="0.3" />
          <path d="M4.6 0.6L5.9 1.1" stroke="#000" strokeWidth="0.4" />
        </pattern>
        <mask height="160" id="passport-ink" maskUnits="userSpaceOnUse" width="220" x="-10" y="-10">
          <rect fill="#fff" height="160" width="220" x="-10" y="-10" />
          <rect fill="url(#passport-wear)" height="160" width="220" x="-10" y="-10" />
        </mask>
        <clipPath id="passport-pages">
          <path d={LEFT_PAGE} />
          <path d={RIGHT_PAGE} />
        </clipPath>
      </defs>

      <rect fill="#0b1c56" height="138" rx="8" width="200" />
      <rect
        fill="none"
        height="135.6"
        rx="7"
        stroke="#1a4387"
        strokeWidth="1"
        width="197.6"
        x="1.2"
        y="1.2"
      />

      <g fill="#d6caaf">
        <path d={LEFT_PAGE} transform="translate(-0.8 4)" />
        <path d={RIGHT_PAGE} transform="translate(0.8 4)" />
      </g>
      <g fill="#e8dfc9">
        <path d={LEFT_PAGE} transform="translate(-0.4 2)" />
        <path d={RIGHT_PAGE} transform="translate(0.4 2)" />
      </g>
      <g fill="#f8f3e7">
        <path d={LEFT_PAGE} />
        <path d={RIGHT_PAGE} />
      </g>
      <g clipPath="url(#passport-pages)">
        <rect fill="url(#passport-print)" height="138" width="200" />
        <rect fill="url(#passport-gutter)" height="138" width="28" x="86" />
      </g>
      <path d="M100 8V129.5" stroke="#c4b796" strokeWidth="0.6" />

      <g fill="none" mask="url(#passport-ink)" opacity="0.9">
        <g transform="rotate(-12 48 50)">
          <g
            className="public-stamp [--public-enter-delay:820ms] [transform-box:fill-box] [transform-origin:center]"
            stroke={INK.orange}
          >
            <circle cx="48" cy="50" r="23" strokeWidth="2" />
            <circle cx="48" cy="50" r="16.5" strokeWidth="0.9" />
            <path
              d="M29.4 43.2A19.8 19.8 0 0 1 66.6 43.2M29.4 56.8A19.8 19.8 0 0 0 66.6 56.8"
              strokeDasharray={LETTERING}
              strokeWidth="2.6"
            />
            <circle cx="28.2" cy="50" fill={INK.orange} r="1" stroke="none" />
            <circle cx="67.8" cy="50" fill={INK.orange} r="1" stroke="none" />
            <g transform="translate(38.3 40) scale(0.1)">
              <polygon
                fill={INK.orange}
                points="194,0 0,85 47,94 94,104 146,120 161,83"
                stroke="none"
              />
            </g>
            <path d="M39 57H57" strokeDasharray="2 1 1.4 1 2 1 2.4" strokeWidth="1.8" />
          </g>
        </g>

        <g transform="rotate(9 72 101)">
          <g
            className="public-stamp [--public-enter-delay:900ms] [transform-box:fill-box] [transform-origin:center]"
            stroke={INK.lime}
          >
            <path d="M60.5 92H83.5L87 95.5V106.5L83.5 110H60.5L57 106.5V95.5Z" strokeWidth="1.5" />
            <path
              d="M61.5 94.6H82.5L84.4 96.5V105.5L82.5 107.4H61.5L59.6 105.5V96.5Z"
              strokeWidth="0.6"
            />
            <path d="M62 98.6H82" strokeDasharray="1.8 1 1.2 1 2.2 1 1.4" strokeWidth="1.8" />
            <path d="M64 103.6H80" strokeDasharray="3 1.4 3 1.4 4" strokeWidth="1.4" />
          </g>
        </g>

        <g transform="rotate(6 152 36)">
          <g
            className="public-stamp [--public-enter-delay:980ms] [transform-box:fill-box] [transform-origin:center]"
            stroke={INK.green}
          >
            <rect height="32" rx="1.5" strokeWidth="1.8" width="48" x="128" y="20" />
            <rect height="26.8" rx="0.8" strokeWidth="0.7" width="42.8" x="130.6" y="22.6" />
            <path d="M134 27.4H170" strokeDasharray={LETTERING} strokeWidth="2.2" />
            <path d="M134 38.5H143M139.8 35.2L143.1 38.5L139.8 41.8" strokeWidth="1.5" />
            <path d="M148 37H170" strokeDasharray="3 1.4 3 1.4 5" strokeWidth="2" />
            <path d="M134 45H166" strokeDasharray="1.2 0.8" strokeWidth="1.1" />
          </g>
        </g>

        <g transform="rotate(-8 140 96)">
          <g
            className="public-stamp [--public-enter-delay:1060ms] [transform-box:fill-box] [transform-origin:center]"
            stroke={INK.blue}
          >
            <ellipse cx="140" cy="96" rx="24" ry="15" strokeWidth="1.8" />
            <ellipse cx="140" cy="96" rx="19.5" ry="10.8" strokeWidth="0.7" />
            <circle cx="118.2" cy="96" fill={INK.blue} r="0.9" stroke="none" />
            <circle cx="161.8" cy="96" fill={INK.blue} r="0.9" stroke="none" />
            <path d="M127 92.5H153" strokeDasharray={LETTERING} strokeWidth="2.2" />
            <path d="M129 99.5H151" strokeDasharray="3 1.4 3 1.4 5" strokeWidth="2" />
          </g>
        </g>
      </g>
    </svg>
  );
}

export default function ServicesHero() {
  return (
    <section
      aria-labelledby="services-title"
      className={`relative isolate flex min-h-[100svh] flex-col justify-center overflow-hidden ${PUBLIC_APP_BLUE} text-white sm:justify-start`}
    >
      <div aria-hidden="true" className={`${DOODLE_LAYER} -z-10`} />
      <div aria-hidden="true" className={`${DOODLE_LAYER} -z-10`} />

      <div className={`${FRAME} relative pt-24 text-center sm:pt-36 lg:pt-40`}>
        <h1
          className="public-enter mx-auto max-w-[19ch] text-balance font-heading font-medium text-[clamp(min(2.1rem,19.9vw),4.2vw,3.6rem)] leading-[1.08] tracking-[-0.03em]"
          id="services-title"
        >
          Travel & Event Services
        </h1>
        <p className="public-enter mx-auto mt-5 max-w-[42ch] text-pretty text-base text-white/70 leading-7 [--public-enter-delay:80ms] sm:text-lg sm:leading-8">
          MICE, visa assistance, event management, branding, sporting hospitality, and pilgrimage
          routes, planned and delivered by one team.
        </p>
        <PublicContactCta
          className="public-enter mx-auto mt-8 border-citius-orange bg-citius-orange text-public-night [--public-enter-delay:120ms] fine-hover:hover:border-[#ffa53d] fine-hover:hover:bg-[#ffa53d]"
          size="compact"
        >
          Talk to our team
        </PublicContactCta>
      </div>

      {/*
        One unit, --s (the passport's width), sizes the whole scene, so the plane noses meet the
        passport's edges at every width. The planes run off the screen edges and the section clips them.
      */}
      <div className="relative mt-8 h-[calc(var(--s)*1.85)] [--s:9rem] sm:mt-10 sm:h-auto sm:min-h-[calc(var(--s)*1.8)] sm:flex-1 sm:[--s:clamp(10rem,16vw,15.5rem)]">
        <div className="absolute bottom-[calc(var(--s)*0.98)] left-1/2 w-(--s) -translate-x-1/2">
          <div className="public-enter -rotate-6 [--public-enter-delay:200ms]">
            <Passport />
          </div>
        </div>

        <div className="absolute right-[calc(50%+var(--s)*0.5)] bottom-[calc(var(--s)*-0.14)] w-[calc(var(--s)*2)]">
          <div className="public-glide [--public-enter-delay:160ms] [--public-glide-from:-22vw_14vh]">
            <div className="public-hover">
              <CitiusPlane className="w-full" tone="orange" />
            </div>
          </div>
        </div>

        <div className="absolute bottom-[calc(var(--s)*-0.1)] left-[calc(50%+var(--s)*0.52)] w-[calc(var(--s)*1.8)]">
          <div className="public-glide [--public-enter-delay:250ms] [--public-glide-from:22vw_14vh]">
            <div className="public-hover [--public-hover-delay:-800ms]">
              <CitiusPlane className="w-full" flip tone="green" />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
