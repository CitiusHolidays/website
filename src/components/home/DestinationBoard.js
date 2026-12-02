import { ArrowUpRight } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import PublicContactCta from "@/components/ui/PublicContactCta";
import { PUBLIC_FRAME, PUBLIC_SECTION_TITLE } from "@/components/ui/publicFrame";
import { PUBLIC_SERVICES } from "@/data/publicServices";
import { cn } from "@/lib/utils";
import { HOME_ABROAD, HOME_INDIA } from "./homeDestinations";
import sections from "./sections.module.css";

// No destination has its own page yet, so each place opens the Trips group on the Services page,
// at the path the matching travel service already declares.
const tripsHref = (serviceId) =>
  `${PUBLIC_SERVICES.find((service) => service.id === serviceId)?.path ?? "/services"}#services-group-trips`;

const REGIONS = [
  {
    destinations: HOME_ABROAD,
    href: tripsHref("international-travel"),
    id: "abroad",
    label: "Abroad",
  },
  {
    destinations: HOME_INDIA,
    href: tripsHref("domestic-travel"),
    id: "india",
    label: "In India",
  },
];

// The section works like a place guide: one place fills a large photograph, and the picker beside
// it swaps which one. Every choice is a native radio, so the swap needs no JavaScript and the
// arrow keys move through the places.
function PlacePicker({ region }) {
  return (
    <fieldset
      className={cn(
        sections.picker,
        "order-2 -mx-4 flex min-w-0 snap-x snap-mandatory scroll-px-4 gap-2 overflow-x-auto px-4 pt-4 [scrollbar-width:none] sm:-mx-6 sm:scroll-px-6 sm:px-6 lg:z-10 lg:order-none lg:m-6 lg:w-[19rem] lg:flex-col lg:gap-1 lg:self-start lg:justify-self-end lg:overflow-visible lg:rounded-[1.1rem] lg:bg-public-night/55 lg:p-2 lg:ring-1 lg:ring-white/15 lg:backdrop-blur-md lg:[grid-area:stage]"
      )}
    >
      <legend className="sr-only">Choose a place {region.label.toLowerCase()}</legend>
      {region.destinations.map((destination, index) => (
        <label
          className={cn(
            sections.pick,
            "flex min-h-14 shrink-0 cursor-pointer snap-start items-center gap-3 rounded-[0.85rem] p-1.5 pr-4 text-public-ink ring-1 ring-public-ink/10 lg:min-h-0 lg:text-white lg:ring-0"
          )}
          key={destination.name}
        >
          <input
            className="sr-only"
            defaultChecked={index === 0}
            name={`home-place-${region.id}`}
            type="radio"
            value={destination.name}
          />
          <span className="relative size-11 shrink-0 overflow-hidden rounded-[0.6rem] bg-public-night">
            <Image alt="" className="object-cover" fill sizes="44px" src={destination.image} />
          </span>
          <span className="font-semibold text-sm leading-tight">{destination.name}</span>
        </label>
      ))}
    </fieldset>
  );
}

function PlaceFeature({ destination, href }) {
  return (
    <article
      className={cn(sections.feature, "absolute inset-0 isolate flex items-end")}
      data-place={destination.name}
    >
      <Image
        alt=""
        className={cn(sections.featureImage, "-z-10 object-cover")}
        fill
        sizes="(min-width: 1408px) 1328px, 100vw"
        src={destination.image}
      />
      <div className="absolute inset-0 -z-10 bg-[linear-gradient(to_top,color-mix(in_oklch,var(--color-public-night)_90%,transparent)_0%,color-mix(in_oklch,var(--color-public-night)_45%,transparent)_42%,transparent_70%),linear-gradient(to_right,color-mix(in_oklch,var(--color-public-night)_55%,transparent)_0%,transparent_55%)]" />
      <div className="flex w-full max-w-[38rem] flex-col items-start gap-5 p-6 sm:p-8 lg:p-12">
        <h3 className="text-balance font-heading font-semibold text-[clamp(2.25rem,5vw,4.25rem)] text-white leading-[0.98] tracking-[-0.035em]">
          {destination.name}
        </h3>
        <p className="text-pretty text-base text-white/85 leading-relaxed sm:text-lg">
          {destination.description}
        </p>
        <Link
          className="group/plan inline-flex min-h-11 items-center gap-3 rounded-full bg-white py-1.5 pr-1.5 pl-5 font-semibold text-public-night text-sm outline-offset-3 transition-colors duration-200 ease-out fine-hover:hover:bg-public-orange focus-visible:outline-3 focus-visible:outline-public-orange"
          href={href}
        >
          Plan a trip like this
          <span
            aria-hidden="true"
            className="grid size-8 place-items-center rounded-full bg-public-night text-white transition-transform duration-200 ease-out fine-hover:group-hover/plan:translate-x-0.5 fine-hover:group-hover/plan:-translate-y-0.5"
          >
            <ArrowUpRight size={16} strokeWidth={2} />
          </span>
        </Link>
      </div>
    </article>
  );
}

export default function DestinationBoard() {
  return (
    <section
      aria-labelledby="home-destinations-title"
      className={cn(sections.board, "bg-public-surface py-24 lg:py-32")}
    >
      <div className={PUBLIC_FRAME}>
        <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-8">
          <div className="max-w-[40rem]">
            <h2 className={PUBLIC_SECTION_TITLE} id="home-destinations-title">
              Ten places worth the trip
            </h2>
            <p className="mt-5 text-pretty text-lg text-public-muted leading-relaxed">
              Five abroad and five across India, from beach offsites to high-altitude road trips.
              Pick one to see why.
            </p>
          </div>
          <fieldset className="flex shrink-0 rounded-full bg-public-paper p-1 shadow-[inset_0_0_0_1px_color-mix(in_oklch,var(--color-public-ink)_10%,transparent)]">
            <legend className="sr-only">Show destinations</legend>
            {REGIONS.map((region, index) => (
              <label className="relative cursor-pointer" key={region.id}>
                <input
                  className="sr-only"
                  defaultChecked={index === 0}
                  name="home-region"
                  type="radio"
                  value={region.id}
                />
                <span
                  className={cn(
                    sections.segment,
                    "flex min-h-11 items-center rounded-full px-6 font-semibold text-public-ink text-sm"
                  )}
                >
                  {region.label}
                </span>
              </label>
            ))}
          </fieldset>
        </div>

        {REGIONS.map((region) => (
          <div
            className="mt-12 grid grid-cols-[minmax(0,1fr)] lg:mt-14 lg:[grid-template-areas:'stage']"
            data-region={region.id}
            key={region.id}
          >
            <PlacePicker region={region} />
            <div className="relative order-1 aspect-[4/5] overflow-hidden rounded-[var(--radius-public-media)] bg-public-night shadow-[0_30px_60px_-36px_color-mix(in_oklch,var(--color-public-night)_75%,transparent)] sm:aspect-[16/11] lg:order-none lg:aspect-auto lg:h-[min(46rem,82vh)] lg:min-h-[34rem] lg:[grid-area:stage]">
              {region.destinations.map((destination) => (
                <PlaceFeature destination={destination} href={region.href} key={destination.name} />
              ))}
            </div>
          </div>
        ))}

        <div className="mt-12 flex flex-wrap items-center justify-between gap-6 border-public-ink/10 border-t pt-8">
          <p className="max-w-[36rem] text-pretty text-public-muted">
            Somewhere else in mind? We plan trips well beyond this list.
          </p>
          <PublicContactCta tone="light">Ask about a destination</PublicContactCta>
        </div>
      </div>
    </section>
  );
}
