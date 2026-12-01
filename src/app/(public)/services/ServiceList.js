"use client";

import {
  ArrowUpRight,
  CalendarCheck,
  Headset,
  Landmark,
  MapPinned,
  MicVocal,
  Palette,
  Plane,
  Plus,
  Presentation,
  ShieldCheck,
  Stamp,
  Trophy,
} from "lucide-react";
import Link from "next/link";
import { useId, useState } from "react";
import {
  PUBLIC_FRAME,
  PUBLIC_PAPER_TEXTURE,
  PUBLIC_SECTION_TITLE,
} from "@/components/ui/publicFrame";
import { SERVICE_GROUPS } from "./serviceGroups";

const SERVICE_ICONS = {
  branding: Palette,
  "celebrity-management": MicVocal,
  "domestic-travel": MapPinned,
  "event-management": CalendarCheck,
  "international-travel": Plane,
  mice: Presentation,
  "onsite-travel-desk": Headset,
  "spiritual-trails": Landmark,
  "sporting-events": Trophy,
  "travel-insurance": ShieldCheck,
  "visa-assistance": Stamp,
};

/**
 * Each group owns one logo colour: Events orange, Trips blue, Paperwork and on-site help green.
 * The blue tints are light, saturated tints of the Citius blue hue. Laying the brand blue over
 * the warm paper at low opacity greys it out. Text on every tint stays the night ink, so contrast
 * never depends on the colour.
 */
const GROUP_STYLE = {
  events: {
    band: "bg-citius-orange/15",
    edge: "bg-citius-orange",
    fill: "bg-citius-orange",
    fillIcon: "text-public-night",
    hover: "bg-citius-orange/8",
    hoverBorder: "fine-hover:group-hover/row:border-citius-orange",
    link: "bg-citius-orange text-public-night fine-hover:hover:bg-[#ffa53d]",
    open: "bg-citius-orange/15",
    pill: "bg-citius-orange text-public-night",
    tile: "bg-citius-orange text-public-night",
  },
  support: {
    band: "bg-citius-green/18",
    edge: "bg-citius-green",
    fill: "bg-citius-green",
    fillIcon: "text-public-night",
    hover: "bg-citius-green/10",
    hoverBorder: "fine-hover:group-hover/row:border-citius-green",
    link: "bg-citius-green text-public-night",
    open: "bg-citius-green/18",
    pill: "bg-citius-green text-public-night",
    tile: "bg-citius-green text-public-night",
  },
  trips: {
    band: "bg-[oklch(0.915_0.055_258)]",
    edge: "bg-citius-blue",
    fill: "bg-citius-blue",
    fillIcon: "text-white",
    hover: "bg-[oklch(0.962_0.025_258)]",
    hoverBorder: "fine-hover:group-hover/row:border-citius-blue",
    link: "bg-citius-blue text-white fine-hover:hover:bg-citius-blue-deep",
    open: "bg-[oklch(0.935_0.045_258)]",
    pill: "bg-citius-blue text-white",
    tile: "bg-citius-blue text-white",
  },
};

/** Numbers run through the whole list, so the last one says how much one team handles. */
const NUMBERED_GROUPS = (() => {
  let count = 0;
  return SERVICE_GROUPS.map((group) => ({
    ...group,
    rows: group.services.map((service) => {
      count += 1;
      return { number: String(count).padStart(2, "0"), service };
    }),
  }));
})();

function hasOwnPage(service) {
  return service.path !== "/services";
}

/** "Covers venue and destination shortlisting, delegate logistics and ..." */
function coversLine(service) {
  const points = [...service.talkingPoints];
  const last = points.pop();
  return points.length > 0 ? `Covers ${points.join(", ")} and ${last}.` : `Covers ${last}.`;
}

function pageLinkLabel(service) {
  return service.id === "mice" ? "See the MICE page" : `See ${service.title}`;
}

/** The row's three columns, shared by its header and its open panel so they line up. */
const ROW_GRID =
  "grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 px-3 sm:px-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)_2.5rem] lg:gap-x-10";
/** Panel text starts under the title: tile (2.75rem) plus gap, and the number column from sm. */
const PANEL_INDENT = "pl-[3.5rem] sm:pl-[6.5rem]";

/**
 * One service. The whole header row is the disclosure button. Hover lays a soft tint of the
 * group colour across the row; an open row takes a stronger tint, a group-colour edge, and its
 * toggle fills with the colour. Every change is opacity or transform, and none moves under
 * reduced motion.
 */
function ServiceRow({ isOpen, number, onToggle, service, style }) {
  const baseId = useId();
  const buttonId = `${baseId}-button`;
  const panelId = `${baseId}-panel`;
  const Icon = SERVICE_ICONS[service.id] ?? Presentation;

  return (
    <li className="group/row relative isolate">
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 -z-10 rounded-2xl ${style.hover} opacity-0 transition-opacity duration-200 ease-out motion-reduce:transition-none ${isOpen ? "" : "fine-hover:group-hover/row:opacity-100"}`}
      />
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 -z-10 overflow-hidden rounded-2xl ${style.open} transition-opacity duration-200 ease-out motion-reduce:transition-none ${isOpen ? "opacity-100" : "opacity-0"}`}
      >
        <span
          className={`${PUBLIC_PAPER_TEXTURE} opacity-25 mix-blend-multiply [mask-image:linear-gradient(to_right,transparent,black_70%)]`}
        />
        <span className={`absolute top-4 bottom-4 left-0 w-1 rounded-r-full ${style.edge}`} />
      </span>
      <span
        aria-hidden="true"
        className={`absolute inset-x-3 bottom-0 h-px bg-public-ink/10 sm:inset-x-5 ${isOpen ? "opacity-0" : ""}`}
      />

      <div className={`relative items-center py-4 lg:py-5 ${ROW_GRID}`}>
        <h4 className="min-w-0">
          <button
            aria-controls={panelId}
            aria-expanded={isOpen}
            className="flex w-full items-center gap-3 text-left after:absolute after:inset-0 after:rounded-2xl focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-public-orange-ink focus-visible:after:-outline-offset-2 sm:gap-4"
            id={buttonId}
            onClick={onToggle}
            type="button"
          >
            <span
              aria-hidden="true"
              className="hidden w-8 shrink-0 font-heading text-public-ink/70 text-sm tabular-nums sm:block"
            >
              {number}
            </span>
            <span
              aria-hidden="true"
              className={`grid size-11 shrink-0 place-items-center rounded-xl ${style.tile}`}
            >
              <Icon className="size-5" strokeWidth={1.75} />
            </span>
            <span className="min-w-0 text-balance font-heading font-semibold text-[clamp(1.4rem,3.1vw,2.6rem)] text-public-night leading-[1.08] tracking-[-0.035em]">
              {service.title}
            </span>
          </button>
        </h4>
        <p className="hidden text-pretty text-base text-public-ink/78 leading-7 lg:block">
          {service.description}
        </p>
        <span
          aria-hidden="true"
          className={`pointer-events-none relative grid size-10 shrink-0 place-items-center rounded-full border ${isOpen ? "border-transparent" : `border-public-ink/20 ${style.hoverBorder}`}`}
        >
          <span
            className={`absolute inset-0 rounded-full ${style.fill} transition-[opacity,scale] duration-200 ease-out motion-reduce:transition-none ${isOpen ? "scale-100 opacity-100" : "scale-50 opacity-0"}`}
          />
          <Plus
            className={`relative size-5 transition-transform duration-200 ease-out motion-reduce:transition-none ${isOpen ? `rotate-45 ${style.fillIcon}` : "text-public-night"}`}
            strokeWidth={2}
          />
        </span>
      </div>

      <section
        aria-labelledby={buttonId}
        className={`grid ${isOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}
        id={panelId}
        inert={!isOpen}
      >
        <div className="overflow-hidden">
          <div
            className={`pb-7 transition-[opacity,translate] duration-200 ease-out motion-reduce:transition-none ${ROW_GRID} ${isOpen ? "translate-y-0 opacity-100" : "-translate-y-2 opacity-0"}`}
          >
            <div className={`max-w-[56ch] ${PANEL_INDENT}`}>
              <p className="text-pretty text-base text-public-ink/78 leading-7 lg:hidden">
                {service.description}
              </p>
              <p className="mt-3 text-pretty text-base text-public-night leading-7 lg:mt-0">
                {coversLine(service)}
              </p>
            </div>
            <div
              className={`col-span-2 mt-4 flex flex-col items-start gap-4 lg:col-span-1 lg:mt-0 ${PANEL_INDENT} lg:pl-0`}
            >
              <p className="text-pretty text-public-ink/80 text-sm leading-6">
                For {service.usefulFor.join(", ")}
              </p>
              {hasOwnPage(service) ? (
                <Link
                  className={`inline-flex min-h-11 items-center gap-2 rounded-full px-5 font-medium text-sm transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-public-orange-ink focus-visible:outline-offset-2 ${style.link}`}
                  href={service.path}
                >
                  {pageLinkLabel(service)}
                  <ArrowUpRight aria-hidden="true" className="size-4" strokeWidth={2} />
                </Link>
              ) : null}
            </div>
          </div>
        </div>
      </section>
    </li>
  );
}

/**
 * What we handle: every service as one numbered list in large type, read like a contents page.
 * Each group sits under a band of its logo colour, and each row carries an icon tile in that
 * colour, so the colour changes as the reader scrolls. A title opens to show what the service
 * covers and who it suits; one row opens at a time so the list keeps its rhythm.
 */
export default function ServiceList() {
  const [openId, setOpenId] = useState("mice");

  return (
    <section
      aria-labelledby="services-list-title"
      className="relative isolate bg-public-paper py-20 text-public-ink [overflow:clip] lg:py-28"
      id="services-list"
    >
      <div
        aria-hidden="true"
        className={`${PUBLIC_PAPER_TEXTURE} -z-10 opacity-40 [mask-image:linear-gradient(to_bottom,transparent,black_20%,black_80%,transparent)]`}
      />
      <div className={PUBLIC_FRAME}>
        <div className="grid gap-6 lg:grid-cols-12 lg:items-end">
          <h2 className={`${PUBLIC_SECTION_TITLE} lg:col-span-6`} id="services-list-title">
            What we handle
          </h2>
          <p className="max-w-[44ch] text-pretty text-base text-public-ink/78 leading-7 lg:col-span-5 lg:col-start-8">
            Book one service on its own, or put several together for one trip or event.
          </p>
        </div>
        <div className="mt-12 grid gap-12 lg:mt-16 lg:gap-16">
          {NUMBERED_GROUPS.map((group) => {
            const style = GROUP_STYLE[group.id];
            const titleId = `services-group-${group.id}`;
            return (
              <section
                aria-labelledby={titleId}
                className="scroll-mt-28"
                data-service-group={group.id}
                key={group.id}
              >
                <h3
                  className={`relative isolate flex items-center justify-between gap-4 overflow-hidden rounded-2xl ${style.band} py-4 pr-4 pl-6 sm:pr-5 sm:pl-8`}
                  id={titleId}
                >
                  <span
                    aria-hidden="true"
                    className={`absolute inset-y-0 left-0 w-2 ${style.edge}`}
                  />
                  <span className="font-heading font-semibold text-[clamp(1.25rem,2vw,1.6rem)] text-public-night tracking-[-0.025em]">
                    {group.title}
                  </span>
                  <span
                    className={`shrink-0 rounded-full px-3 py-1 font-medium text-sm tabular-nums ${style.pill}`}
                  >
                    {group.rows.length} services
                  </span>
                </h3>
                <ul className="mt-3">
                  {group.rows.map(({ number, service }) => (
                    <ServiceRow
                      isOpen={openId === service.id}
                      key={service.id}
                      number={number}
                      onToggle={() =>
                        setOpenId((current) => (current === service.id ? null : service.id))
                      }
                      service={service}
                      style={style}
                    />
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      </div>
    </section>
  );
}
