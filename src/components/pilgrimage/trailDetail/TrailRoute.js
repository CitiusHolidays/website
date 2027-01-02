import { BedDouble, Coffee, Footprints, Mountain, Plane, Truck } from "lucide-react";
import Image from "next/image";
import { PUBLIC_FRAME, PUBLIC_SECTION_TITLE } from "@/components/ui/publicFrame";
import { cn } from "@/lib/utils";
import { heroSupportingLine } from "./trailArt";

const RAIL_WIDTH = 56;
const RAIL_CENTRE = RAIL_WIDTH / 2;
const RAIL_SWAY = 13;

/**
 * One stretch of the route line, from this day's marker down to the next one. Each stretch leaves
 * and arrives vertically and sways the other way from the last, so the stretches join into a single
 * hand-drawn line down the page. A finer second stroke beside it gives the engraved double line.
 */
function RouteStroke({ sway }) {
  const path = (offset) =>
    `M${RAIL_CENTRE + offset} 0 C${RAIL_CENTRE + offset} 24 ${RAIL_CENTRE + offset + sway} 24 ${RAIL_CENTRE + offset + sway} 50 S${RAIL_CENTRE + offset} 76 ${RAIL_CENTRE + offset} 100`;
  return (
    <svg
      aria-hidden="true"
      className="absolute inset-y-0 left-0 h-full text-[#102a83]"
      fill="none"
      preserveAspectRatio="none"
      viewBox={`0 0 ${RAIL_WIDTH} 100`}
      width={RAIL_WIDTH}
    >
      <path
        d={path(0)}
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="2.5"
        vectorEffect="non-scaling-stroke"
      />
      <path
        d={path(5)}
        opacity="0.35"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="1"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

function MetaRow({ entries, className }) {
  const present = entries.filter(([, value]) => Boolean(value));
  if (present.length === 0) {
    return null;
  }
  return (
    <ul className={cn("flex flex-wrap gap-x-5 gap-y-1.5 text-sm", className)}>
      {present.map(([Icon, value]) => (
        <li className="inline-flex items-center gap-1.5" key={value}>
          <Icon aria-hidden="true" className="size-4 shrink-0 text-public-orange-ink" />
          {value}
        </li>
      ))}
    </ul>
  );
}

/** The day in a few short lines, ahead of the paragraph that tells it in full. */
function DayAtAGlance({ items }) {
  if (!items?.length) {
    return null;
  }
  return (
    <ul className="mt-4 max-w-[62ch] gap-x-8 text-[0.95rem] text-public-night leading-snug sm:columns-2">
      {items.map((item) => (
        <li className="break-inside-avoid text-balance ps-4 pb-1.5 -indent-4" key={item}>
          {item}
        </li>
      ))}
    </ul>
  );
}

function DayPhoto({ item }) {
  if (!item.image?.src) {
    return null;
  }
  return (
    <div className="relative aspect-4/3 w-full overflow-hidden rounded-2xl bg-public-ink/5">
      <Image
        alt={item.image.alt || item.title || ""}
        className="object-cover"
        fill
        sizes="(max-width: 1023px) 90vw, 19rem"
        src={item.image.src}
      />
    </div>
  );
}

function RouteDay({ item, index, isLast }) {
  const onFoot = Boolean(item.trek);
  const hasPhoto = Boolean(item.image?.src);
  return (
    <li className="relative grid grid-cols-[3.5rem_minmax(0,1fr)] gap-x-4 sm:gap-x-6 lg:grid-cols-[3.5rem_minmax(0,1fr)_19rem] lg:gap-x-10">
      <div className="relative row-span-2 lg:row-span-1">
        {isLast ? null : <RouteStroke sway={index % 2 === 0 ? RAIL_SWAY : -RAIL_SWAY} />}
        <span
          aria-hidden="true"
          className={cn(
            "relative z-10 mx-auto grid size-11 place-items-center rounded-full font-heading font-semibold tabular-nums ring-2",
            onFoot
              ? "bg-citius-orange text-public-night ring-citius-orange"
              : "bg-public-paper text-[#102a83] ring-[#102a83]"
          )}
        >
          {index + 1}
        </span>
      </div>

      <div className={cn("min-w-0 pt-1.5 lg:pb-20", hasPhoto ? "pb-6" : "pb-14")}>
        <h3 className="text-balance font-heading font-semibold text-[min(1.25rem,6.7vw)] text-public-night leading-snug tracking-[-0.015em] md:text-2xl">
          <span className="sr-only">{item.day || `Day ${index + 1}`}: </span>
          {item.title}
        </h3>
        <MetaRow
          className="mt-2.5 font-medium text-[#102a83]"
          entries={[
            [Mountain, item.altitude],
            [Footprints, item.trek],
            [Plane, item.flight],
          ]}
        />
        <DayAtAGlance items={item.highlights} />
        <p className="mt-4 max-w-[62ch] text-base text-public-ink/80 leading-relaxed">
          {item.desc}
        </p>
        <MetaRow
          className="mt-5 text-public-muted"
          entries={[
            [BedDouble, item.accommodation === "N/A" ? null : item.accommodation],
            [Coffee, item.meals],
            [Truck, item.transport],
          ]}
        />
      </div>

      {hasPhoto ? (
        <div className="col-start-2 pb-14 lg:col-start-3 lg:pt-1.5 lg:pb-20">
          <DayPhoto item={item} />
        </div>
      ) : null}
    </li>
  );
}

/**
 * The day-by-day itinerary drawn as one route line in Citius blue, a marker for each day. Days on
 * foot (the kora) take an orange marker.
 */
export default function TrailRoute({ trail, bandSrc }) {
  const { itinerary } = trail;
  if (!itinerary?.length) {
    return null;
  }
  const hasDaysOnFoot = itinerary.some((item) => item.trek);
  // The hero may already show the positioning line; say it once.
  const routeIntro = heroSupportingLine(trail) === trail.positioning ? null : trail.positioning;

  return (
    <section
      aria-labelledby="trail-route-title"
      className="scroll-mt-20 bg-public-paper pt-20 pb-10 lg:pt-28"
      id="trail-route"
    >
      <div className={PUBLIC_FRAME}>
        <div className="grid gap-6 lg:grid-cols-12 lg:items-end lg:gap-16">
          <h2 className={`${PUBLIC_SECTION_TITLE} lg:col-span-6`} id="trail-route-title">
            The route, day by day
          </h2>
          <div className="max-w-[52ch] text-base text-public-ink/75 leading-relaxed lg:col-span-6">
            {routeIntro ? <p>{routeIntro}</p> : null}
            {hasDaysOnFoot ? (
              <p className="mt-3 flex items-center gap-2.5 text-public-night text-sm">
                <span
                  aria-hidden="true"
                  className="size-3.5 shrink-0 rounded-full bg-citius-orange"
                />
                Orange marks the days with a trek on foot.
              </p>
            ) : null}
          </div>
        </div>

        {bandSrc ? (
          <div className="relative mt-12 aspect-12/5 overflow-hidden rounded-[1.75rem] ring-1 ring-public-ink/8">
            <Image
              alt=""
              className="object-cover object-bottom"
              fill
              sizes="(max-width: 1439px) 100vw, 86rem"
              src={bandSrc}
            />
          </div>
        ) : null}

        <ol className="mx-auto mt-14 max-w-6xl lg:mt-20">
          {itinerary.map((item, index) => (
            <RouteDay
              index={index}
              isLast={index === itinerary.length - 1}
              item={item}
              key={item.day || item.title}
            />
          ))}
        </ol>
      </div>
    </section>
  );
}
