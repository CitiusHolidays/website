"use client";

import { ArrowUpRight, Plus } from "lucide-react";
import Link from "next/link";
import { useId, useState } from "react";
import {
  PUBLIC_FRAME,
  PUBLIC_PAPER_TEXTURE,
  PUBLIC_SECTION_TITLE,
} from "@/components/ui/publicFrame";
import { SERVICE_GROUPS } from "./serviceGroups";

/**
 * Each group owns one logo colour, used as ink: Events orange, Trips blue, Paperwork and on-site
 * help green. The orange and the green are deepened until they read on paper as text.
 */
const GROUP_INK = {
  events: {
    hover: "fine-hover:group-hover/row:text-public-orange-ink",
    text: "text-public-orange-ink",
  },
  support: {
    hover: "fine-hover:group-hover/row:text-[oklch(0.42_0.105_135)]",
    text: "text-[oklch(0.42_0.105_135)]",
  },
  trips: {
    hover: "fine-hover:group-hover/row:text-[#102a83]",
    text: "text-[#102a83]",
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

/**
 * Number, title, toggle; from lg the one-line description sits between title and toggle. Below
 * 20rem (a phone at 200% zoom) the title takes a line of its own, clear of the toggle. The title never
 * gets less room than its longest word, whatever the description beside it would like.
 */
const ROW_GRID =
  "grid grid-cols-[min(2.75rem,14vw)_minmax(0,1fr)_min(1.5rem,7.5vw)] gap-x-[min(0.75rem,3.75vw)] max-[19.99rem]:gap-y-2 sm:grid-cols-[4.5rem_minmax(0,1fr)_1.5rem] sm:gap-x-4 lg:grid-cols-[4.5rem_minmax(min-content,1fr)_minmax(0,17rem)_1.5rem] lg:gap-x-6";

const ROW_TYPE =
  "font-heading text-[clamp(min(1.4rem,7.5vw),3.1vw,2.6rem)] max-[19.99rem]:text-[min(1.4rem,11.8vw)] leading-[1.08] tracking-[-0.035em]";

/**
 * One service. The whole header row is the disclosure button. The number and the title share one
 * size and one baseline, as on a contents page; hovering or opening the row inks the title in the
 * group's colour.
 */
function ServiceRow({ ink, isOpen, number, onToggle, service }) {
  const baseId = useId();
  const buttonId = `${baseId}-button`;
  const panelId = `${baseId}-panel`;

  return (
    <li className="group/row border-public-ink/15 border-b">
      <div className={`relative items-start py-4 lg:py-5 ${ROW_GRID}`}>
        <span aria-hidden="true" className={`self-baseline tabular-nums ${ROW_TYPE} ${ink.text}`}>
          {number}
        </span>
        <h4 className="min-w-0 max-[19.99rem]:col-span-full max-[19.99rem]:row-start-2">
          <button
            aria-controls={panelId}
            aria-expanded={isOpen}
            className={`block w-full text-balance text-left font-semibold transition-colors duration-200 after:absolute after:inset-0 after:rounded-md focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-public-orange-ink motion-reduce:transition-none ${ROW_TYPE} ${isOpen ? ink.text : `text-public-night ${ink.hover}`}`}
            id={buttonId}
            onClick={onToggle}
            type="button"
          >
            {service.title}
          </button>
        </h4>
        <p className="hidden self-baseline text-pretty text-base text-public-ink/78 leading-6 lg:block">
          {service.description}
        </p>
        <Plus
          aria-hidden="true"
          className={`mt-[0.1rem] size-[min(1.5rem,7.5vw)] text-public-night transition-transform duration-200 ease-out motion-reduce:transition-none max-[19.99rem]:col-start-3 lg:mt-2.5 ${isOpen ? "rotate-45" : ""}`}
          strokeWidth={1.75}
        />
      </div>

      <section
        aria-labelledby={buttonId}
        className={`grid ${isOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}
        id={panelId}
        inert={!isOpen}
      >
        <div className="overflow-hidden">
          <div
            className={`pt-1 pb-8 transition-[opacity,translate] duration-200 ease-out motion-reduce:transition-none lg:pb-10 ${ROW_GRID} ${isOpen ? "translate-y-0 opacity-100" : "-translate-y-2 opacity-0"}`}
          >
            <div className="col-start-2 max-w-[52ch] text-pretty text-base leading-7 max-[19.99rem]:col-span-full max-[19.99rem]:col-start-1">
              <p className="mb-3 text-public-ink/78 lg:hidden">{service.description}</p>
              <p className="text-public-night">{coversLine(service)}</p>
            </div>
            <div className="col-span-2 col-start-2 mt-3 max-[19.99rem]:col-span-full max-[19.99rem]:col-start-1 lg:col-start-3 lg:mt-0">
              <p className="text-pretty text-base text-public-ink/78 leading-7">
                For {service.usefulFor.join(", ")}
              </p>
              {hasOwnPage(service) ? (
                <Link
                  className="mt-3 inline-flex min-h-11 items-center gap-1.5 rounded-sm font-semibold text-base text-public-night underline decoration-1 underline-offset-[0.3em] transition-[text-decoration-thickness] duration-200 fine-hover:hover:decoration-2 focus-visible:outline-2 focus-visible:outline-public-orange-ink focus-visible:outline-offset-4"
                  href={service.path}
                >
                  {pageLinkLabel(service)}
                  <ArrowUpRight aria-hidden="true" className="size-4" strokeWidth={2.25} />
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
 * What we handle: every service as one numbered list in large type, read like the contents page of
 * a book. The group names stand in the margin and stay in view beside their services. A title opens
 * to show what the service covers and who it suits; one row opens at a time.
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
        <div className="mt-14 grid gap-16 lg:mt-20 lg:gap-24">
          {NUMBERED_GROUPS.map((group) => {
            const ink = GROUP_INK[group.id];
            const groupId = `services-group-${group.id}`;
            const titleId = `${groupId}-title`;
            return (
              <section
                aria-labelledby={titleId}
                className="grid scroll-mt-28 border-public-night border-t lg:grid-cols-12 lg:gap-x-6"
                data-service-group={group.id}
                id={groupId}
                key={group.id}
              >
                <div className="pt-4 pb-2 lg:sticky lg:top-28 lg:col-span-3 lg:self-start lg:pt-6">
                  <h3
                    className={`max-w-[12ch] text-balance font-heading font-semibold text-[clamp(1.25rem,2vw,1.6rem)] leading-[1.15] tracking-[-0.025em] max-lg:max-w-none ${ink.text}`}
                    id={titleId}
                  >
                    {group.title}
                  </h3>
                  <p className="mt-1 text-base text-public-ink/78">{group.rows.length} services</p>
                </div>
                <ul className="lg:col-span-9 [&>li:last-child]:border-b-0">
                  {group.rows.map(({ number, service }) => (
                    <ServiceRow
                      ink={ink}
                      isOpen={openId === service.id}
                      key={service.id}
                      number={number}
                      onToggle={() =>
                        setOpenId((current) => (current === service.id ? null : service.id))
                      }
                      service={service}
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
