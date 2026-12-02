import { ArrowRight, Briefcase, Globe, MapPinned, Trophy } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import PaperPlane from "@/components/ui/PaperPlane";
import { PUBLIC_FRAME, PUBLIC_SECTION_TITLE } from "@/components/ui/publicFrame";
import { PUBLIC_HOME_SERVICES } from "@/data/publicServices";
import { cn } from "@/lib/utils";
import Goa from "@/static/places/goa.webp";
import styles from "./home.module.css";
import sections from "./sections.module.css";

const F1_RACE_IMAGE =
  "https://cdn.sanity.io/images/469zdu2i/production/f56db0ac6b4d193018bdbc901da9e5602322fe98-4032x3024.png";
const GLOBAL_VOYAGES_IMAGE =
  "https://cdn.sanity.io/images/469zdu2i/production/686c6e64e3b26f7e4eede8639b3b049c7e534748-3024x4032.jpg";

// Dashed routes in overlay percentages. The plane keyframes are sampled from these same curves.
const ROUTES = {
  desktop: {
    green: "M31 4 C36 70 64 18 93 34",
    orange: "M27 2 C26 62 40 88 55 86",
  },
  mobile: {
    green: "M54 2 C62 40 94 34 86 78",
    orange: "M46 2 C40 44 6 40 16 86",
  },
};

// The four service lines the home page leads with. The summaries are the short versions from the
// services the company already lists; each line keeps its own photograph and icon.
const SERVICE_META = {
  "domestic-travel": {
    Icon: MapPinned,
    position: "object-[50%_50%]",
    src: Goa,
    summary:
      "Heritage circuits, beach offsites, hill retreats, and regional incentive trips across India.",
  },
  "international-travel": {
    Icon: Globe,
    position: "object-[50%_40%]",
    src: GLOBAL_VOYAGES_IMAGE,
    summary:
      "International itineraries for corporate groups, incentive winners, and family holidays.",
  },
  mice: {
    Icon: Briefcase,
    position: "object-[50%_50%]",
    src: "/gallery/mice.webp",
    summary:
      "End-to-end management for meetings, incentives, conferences, and exhibitions worldwide.",
  },
  "sporting-events": {
    Icon: Trophy,
    position: "object-[55%_50%]",
    src: F1_RACE_IMAGE,
    summary: "Hospitality packages, hotel logistics, and ground support at major global sports.",
  },
};

const SERVICES = PUBLIC_HOME_SERVICES.map((service) => ({
  ...SERVICE_META[service.id],
  href: service.path,
  id: service.id,
  title: service.home.title,
}));

// Each row is a native radio, so choosing a trip type needs no JavaScript and the arrow keys move
// through the list. The photo beside the list follows the checked row, and on a mouse it also
// follows the hovered row.
function ServiceRow({ first, service }) {
  const { Icon } = service;
  return (
    <li className="border-public-ink/10 border-t first:border-t-0">
      <div className={cn(sections.serviceRow, "-mx-4 px-4 py-5")}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-6">
          <label className="flex flex-1 cursor-pointer items-start gap-4">
            <input
              className="sr-only"
              defaultChecked={first}
              name="home-service"
              type="radio"
              value={service.id}
            />
            <span
              aria-hidden="true"
              className={cn(
                sections.serviceIcon,
                "mt-0.5 grid size-11 shrink-0 place-items-center rounded-xl bg-public-surface text-public-blue"
              )}
            >
              <Icon size={20} strokeWidth={1.8} />
            </span>
            <span className="min-w-0">
              <span className="block font-heading font-semibold text-public-ink text-xl leading-tight">
                {service.title}
              </span>
              <span className="mt-1.5 block text-pretty text-public-muted leading-relaxed">
                {service.summary}
              </span>
            </span>
          </label>
          <Link
            className="group/details ms-15 inline-flex min-h-11 shrink-0 items-center gap-1.5 self-start font-semibold text-public-blue text-sm transition-colors duration-200 ease-out fine-hover:hover:text-public-orange-ink focus-visible:outline-2 focus-visible:outline-public-orange focus-visible:outline-offset-2 sm:ms-0 sm:self-center"
            href={service.href}
          >
            Details<span className="sr-only"> about {service.title}</span>
            <ArrowRight
              aria-hidden="true"
              className="transition-transform duration-200 ease-out fine-hover:group-hover/details:translate-x-0.5"
              size={16}
            />
          </Link>
        </div>
        <div aria-hidden="true" className={sections.rowPhoto}>
          <div className="min-h-0 overflow-hidden">
            <div className="relative mt-4 aspect-[16/10] overflow-hidden rounded-xl bg-public-night">
              <Image
                alt=""
                className={cn("object-cover", service.position)}
                fill
                sizes="(min-width: 1024px) 1px, 100vw"
                src={service.src}
              />
            </div>
          </div>
        </div>
      </div>
    </li>
  );
}

function ServicePhoto({ service }) {
  return (
    <div className={cn(sections.photo, "absolute inset-0 isolate flex items-end")}>
      <Image
        alt=""
        className={cn("-z-10 object-cover", service.position)}
        fill
        sizes="(min-width: 1024px) 36vw, 1px"
        src={service.src}
      />
      <div className="absolute inset-0 -z-10 bg-[linear-gradient(to_top,color-mix(in_oklch,var(--color-public-night)_90%,transparent)_0%,color-mix(in_oklch,var(--color-public-night)_40%,transparent)_38%,transparent_62%)]" />
      <div className="p-6 sm:p-7">
        <p className="font-heading font-semibold text-2xl text-white sm:text-3xl">
          {service.title}
        </p>
        <p className="mt-2 max-w-[30rem] text-pretty text-sm text-white/85 leading-relaxed">
          {service.summary}
        </p>
      </div>
    </div>
  );
}

function Route({ d, tone }) {
  return (
    <path
      d={d}
      fill="none"
      stroke={tone === "orange" ? "var(--color-public-orange)" : "var(--color-public-green)"}
      strokeDasharray="1 9"
      strokeLinecap="round"
      strokeWidth="3"
      vectorEffect="non-scaling-stroke"
    />
  );
}

function FlightPaths() {
  return (
    <div aria-hidden="true" className={styles.flight}>
      <div className={styles.routes}>
        <div className={styles.routesInner}>
          <svg className={styles.routesDesktop} preserveAspectRatio="none" viewBox="0 0 100 100">
            <Route d={ROUTES.desktop.orange} tone="orange" />
            <Route d={ROUTES.desktop.green} tone="green" />
          </svg>
          <svg className={styles.routesMobile} preserveAspectRatio="none" viewBox="0 0 100 100">
            <Route d={ROUTES.mobile.orange} tone="orange" />
            <Route d={ROUTES.mobile.green} tone="green" />
          </svg>
        </div>
      </div>
      <div className={cn(styles.plane, styles.planeOrange)}>
        <PaperPlane tone="orange" />
      </div>
      <div className={cn(styles.plane, styles.planeGreen)}>
        <PaperPlane tone="green" />
      </div>
    </div>
  );
}

export default function FlightServices() {
  return (
    <section
      aria-labelledby="home-services-title"
      className={cn(styles.flightScope, "relative bg-public-paper pb-24 lg:pb-32")}
    >
      <FlightPaths />
      <div className={cn(PUBLIC_FRAME, "relative z-[2]")}>
        <div className="grid pt-[17rem] md:grid-cols-12 md:pt-28 lg:pt-[13.5rem]">
          <div className="md:col-span-6 md:col-start-7 lg:col-span-5 lg:col-start-8">
            <h2 className={PUBLIC_SECTION_TITLE} id="home-services-title">
              What we plan every week
            </h2>
            <p className="mt-5 max-w-[30rem] text-pretty text-lg text-public-muted leading-relaxed">
              Choose the kind of trip you have in mind to see how we handle it.
            </p>
          </div>
        </div>

        <div
          className={cn(
            sections.services,
            "mt-14 grid gap-10 lg:mt-20 lg:grid-cols-12 lg:items-start lg:gap-14"
          )}
        >
          <fieldset className="min-w-0 lg:col-span-7">
            <legend className="sr-only">Choose a kind of trip</legend>
            <ul className="border-public-ink/10 border-b">
              {SERVICES.map((service, index) => (
                <ServiceRow first={index === 0} key={service.id} service={service} />
              ))}
            </ul>
            <Link
              className="group mt-10 inline-flex min-h-12 items-center gap-2 rounded-full bg-public-blue ps-6 pe-5 font-semibold text-sm text-white transition-colors duration-200 ease-out fine-hover:hover:bg-public-night focus-visible:outline-2 focus-visible:outline-public-orange focus-visible:outline-offset-3 active:scale-[0.99]"
              href="/services"
            >
              Explore all services
              <ArrowRight
                aria-hidden="true"
                className="transition-transform duration-200 ease-out fine-hover:group-hover:translate-x-0.5"
                size={16}
              />
            </Link>
          </fieldset>

          <div className="hidden lg:sticky lg:top-28 lg:col-span-5 lg:block">
            <div className="relative aspect-[4/5] overflow-hidden rounded-[var(--radius-public-media)] bg-public-night shadow-[var(--shadow-public-media)]">
              {SERVICES.map((service) => (
                <ServicePhoto key={service.id} service={service} />
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
