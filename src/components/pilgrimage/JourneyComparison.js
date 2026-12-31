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
const VERSION = "table";
const banner = (programme) =>
  programme.isAerial
    ? "/images/pilgrimage/route-aerial.webp"
    : "/images/pilgrimage/route-yatra.webp";
const iconOf = (programme) => (programme.isAerial ? Plane : MountainSnow);
const NOT_STATED = "Ask us";

function Actions({ programme, className }) {
  return (
    <div className={cn("grid gap-2", className)}>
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

/* 1. One dark table, the pictures as its heads. */
function TableVersion() {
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
                <Actions className="sm:grid-cols-2" programme={programme} />
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

/* 2. The climb, day by day, drawn from the itineraries, with the facts under it. */
const CHART = { bottom: 300, height: 340, left: 64, right: 1160, top: 70, width: 1200 };
const LOWEST = 2000;
const HIGHEST = 6000;
const heightY = (metres) =>
  CHART.bottom - ((metres - LOWEST) / (HIGHEST - LOWEST)) * (CHART.bottom - CHART.top);

function ClimbVersion() {
  const walk = PROGRAMMES.find((programme) => !programme.isAerial);
  const flight = PROGRAMMES.find((programme) => programme.isAerial);
  const step = (CHART.right - CHART.left) / walk.heights.length;
  const points = walk.heights.flatMap(({ day, metres }, index) =>
    metres ? [{ day, metres, x: CHART.left + step * (index + 0.5), y: heightY(metres) }] : []
  );
  const line = points.map(({ x, y }, index) => `${index ? "L" : "M"}${x} ${y}`).join("");
  const peak = points.reduce((top, point) => (point.metres > top.metres ? point : top));
  const flightDay = CHART.left + step * 1.5;
  return (
    <div className="mt-12 lg:mt-16">
      <div className="overflow-hidden rounded-[1.75rem] bg-[#102a83] p-4 text-white sm:p-8">
        <div className="overflow-x-auto [scrollbar-width:thin]">
          <svg
            className="h-auto w-full min-w-[44rem]"
            role="img"
            viewBox={`0 0 ${CHART.width} ${CHART.height}`}
          >
            <title>
              Height by day. On foot: up from 2,500 m on day 3 to 5,650 m at Drolma La on day 10. By
              air: 32,000 ft on day 2.
            </title>
            {[3000, 4000, 5000].map((metres) => (
              <g key={metres}>
                <line
                  stroke="rgb(255 255 255 / 0.16)"
                  x1={CHART.left}
                  x2={CHART.right}
                  y1={heightY(metres)}
                  y2={heightY(metres)}
                />
                <text fill="rgb(255 255 255 / 0.65)" fontSize="15" x="0" y={heightY(metres) + 5}>
                  {metres.toLocaleString("en-IN")} m
                </text>
              </g>
            ))}
            <path
              d={`${line}L${points.at(-1).x} ${CHART.bottom}L${points[0].x} ${CHART.bottom}Z`}
              fill="rgb(255 255 255 / 0.12)"
            />
            <path d={line} fill="none" stroke="white" strokeLinejoin="round" strokeWidth="4" />
            {points.map((point) => (
              <circle cx={point.x} cy={point.y} fill="white" key={point.day} r="5" />
            ))}
            <circle cx={peak.x} cy={peak.y} fill="#f7941d" r="10" />
            <text
              fill="white"
              fontSize="19"
              fontWeight="600"
              textAnchor="middle"
              x={peak.x}
              y={peak.y - 20}
            >
              Drolma La, 5,650 m
            </text>
            <path
              d={`M${CHART.left} 46 Q${flightDay} 2 ${CHART.left + step * 3} 46`}
              fill="none"
              stroke="#f7941d"
              strokeDasharray="2 9"
              strokeLinecap="round"
              strokeWidth="4"
            />
            <text
              fill="#ffb35c"
              fontSize="19"
              fontWeight="600"
              x={CHART.left + step * 3 + 14}
              y="40"
            >
              The flight, 32,000 ft (not to scale)
            </text>
            {walk.heights.map(({ day }, index) => (
              <text
                fill="rgb(255 255 255 / 0.75)"
                fontSize="15"
                key={day}
                textAnchor="middle"
                x={CHART.left + step * (index + 0.5)}
                y={CHART.height - 10}
              >
                {day}
              </text>
            ))}
          </svg>
        </div>
      </div>
      <div className="mt-8 grid gap-10 md:grid-cols-2 lg:gap-16">
        {[walk, flight].map((programme) => (
          <article key={programme.slug}>
            <h3 className="font-heading font-semibold text-2xl text-public-night tracking-[-0.025em]">
              {programme.title}
            </h3>
            <dl className="mt-5 divide-y divide-public-ink/12 border-public-ink/12 border-y">
              {programme.facts.map(({ label, value }) => (
                <div
                  className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-4 py-3 text-sm"
                  key={label}
                >
                  <dt className="text-public-muted">{label}</dt>
                  <dd className="text-pretty font-medium text-public-night leading-6">
                    {value ?? NOT_STATED}
                  </dd>
                </div>
              ))}
            </dl>
            <Actions className="mt-6 grid-cols-2" programme={programme} />
          </article>
        ))}
      </div>
    </div>
  );
}

/* 3. Two travel passes on cream paper, each with its big number and a tear-off end. */
function PassVersion() {
  return (
    <ul className="mt-12 grid gap-6 lg:mt-16 lg:grid-cols-2 lg:gap-8">
      {PROGRAMMES.map((programme) => {
        const Icon = iconOf(programme);
        const [length, route, ...rest] = programme.facts;
        return (
          <li
            className="flex flex-col rounded-[1.5rem] bg-[#f7f0e1] text-public-ink shadow-[0_40px_90px_-40px_rgb(4_12_48/0.55)] ring-1 ring-[#e6d9bd]"
            key={programme.slug}
          >
            <div className="flex items-start justify-between gap-4 rounded-t-[1.5rem] bg-[#102a83] p-6 text-white sm:p-8">
              <div>
                <h3 className="font-heading font-semibold text-xl leading-snug tracking-[-0.02em] sm:text-2xl">
                  {programme.title}
                </h3>
                <p className="mt-2 text-sm text-white/75">{route.value}</p>
              </div>
              <Icon aria-hidden="true" className="size-9 shrink-0 text-citius-orange" />
            </div>
            <p className="px-6 pt-7 font-heading font-semibold text-[clamp(2.4rem,5vw,3.75rem)] text-public-night leading-none tracking-[-0.045em] sm:px-8">
              {length.value}
            </p>
            <dl className="grid flex-1 grid-cols-2 content-start gap-x-6 gap-y-5 px-6 py-7 sm:px-8">
              {rest.map(({ label, value }) => (
                <div className={label === "Who can go" ? "col-span-2" : ""} key={label}>
                  <dt className="text-public-muted text-sm">{label}</dt>
                  <dd className="mt-0.5 text-pretty font-medium text-public-night leading-6">
                    {value ?? NOT_STATED}
                  </dd>
                </div>
              ))}
            </dl>
            <div className="relative border-[#cdbb92] border-t-2 border-dashed p-6 before:absolute before:-top-3 before:-left-3 before:size-6 before:rounded-full before:bg-public-paper after:absolute after:-top-3 after:-right-3 after:size-6 after:rounded-full after:bg-public-paper sm:px-8">
              <Actions className="grid-cols-2" programme={programme} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

const VERSIONS = { climb: ClimbVersion, pass: PassVersion, table: TableVersion };

export default function JourneyComparison({ className }) {
  const Version = VERSIONS[VERSION];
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
        <Version />
      </div>
    </AnimatedSection>
  );
}
