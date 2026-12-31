import { ArrowRight, MountainSnow, Plane } from "lucide-react";
import Link from "next/link";
import PublicBannerCard, {
  BANNER_CARD_PRIMARY,
  BANNER_CARD_SECONDARY,
  BANNER_CARD_TITLE,
} from "@/components/ui/PublicBannerCard";
import PublicContactCta from "@/components/ui/PublicContactCta";
import PublicEngravedHero, {
  ENGRAVED_HERO_PRIMARY,
  ENGRAVED_HERO_SECONDARY,
} from "@/components/ui/PublicEngravedHero";
import { PUBLIC_FRAME } from "@/components/ui/publicFrame";
import { getTrailBySlug } from "@/data/trails";
import { PILGRIMAGE_CONTACT_HREFS } from "@/lib/public/contactIntent";
import KailashScene from "./KailashScene";

const routes = [
  {
    banner: "/images/pilgrimage/route-yatra.webp",
    href: "/pilgrimage/kailash-mansarovar-14day",
    icon: MountainSnow,
    id: "yatra",
    includes: [
      "Complete 53km Kora (circumambulation)",
      "Holy dip in Lake Mansarovar",
      "Pashupatinath Temple darshan",
      "Drolma La Pass crossing (5,650m)",
    ],
    subtitle: "The complete journey, on foot around the mountain",
    tagline: getTrailBySlug("kailash-mansarovar-14day")?.tagline,
    title: "14-Day Yatra",
  },
  {
    banner: "/images/pilgrimage/route-aerial.webp",
    href: "/pilgrimage/kailash-aerial-3day",
    icon: Plane,
    id: "aerial",
    includes: [
      "Chartered flight with window seat guarantee",
      "Aerial views of Kailash & Mansarovar",
      "Bageshwari Temple pooja & hawan",
      "Lucknow-Nepalgunj transport in Innova",
    ],
    subtitle: "Darshan from a chartered flight, no trekking",
    tagline: getTrailBySlug("kailash-aerial-3day")?.tagline,
    title: "2N/3D Aerial",
  },
];

function RouteCard({ route }) {
  return (
    <PublicBannerCard
      actions={
        <>
          <Link className={BANNER_CARD_PRIMARY} href={route.href}>
            View itinerary
            <ArrowRight aria-hidden="true" className="size-4" />
            <span className="sr-only">for the {route.title}</span>
          </Link>
          <Link className={BANNER_CARD_SECONDARY} href={PILGRIMAGE_CONTACT_HREFS.enquiry}>
            Ask about dates
          </Link>
        </>
      }
      banner={route.banner}
      icon={route.icon}
      sizes="(max-width: 767px) 100vw, 640px"
      title={
        <h2 className={BANNER_CARD_TITLE} id={`route-${route.id}`}>
          {route.title}
        </h2>
      }
    >
      {route.tagline ? (
        <p className="mt-1.5 font-medium text-citius-orange text-sm tabular-nums">
          {route.tagline}
        </p>
      ) : null}
      <p className="mt-2 text-pretty text-[0.95rem] text-white/70 leading-7">{route.subtitle}</p>
      <ul className="mt-5 grid flex-1 gap-2.5 border-white/10 border-t pt-5 text-sm text-white/80 leading-6">
        {route.includes.map((item) => (
          <li className="flex items-start gap-3" key={item}>
            <span
              aria-hidden="true"
              className="mt-2.5 size-1.5 shrink-0 rounded-full bg-citius-orange"
            />
            {item}
          </li>
        ))}
      </ul>
    </PublicBannerCard>
  );
}

/**
 * The Spiritual Trails hero: a low-poly WebGL Mount Kailash with the kora traced round its base,
 * over a flat picture of the same view that is the first paint and the reduced-motion fallback.
 * The two Kailash programmes rise over the lake as cards; each card's banner is a crop of a real
 * photograph from the spiritual gallery.
 */
export default function SpiritualHero() {
  return (
    <>
      <PublicEngravedHero
        actions={
          <>
            <PublicContactCta
              className={ENGRAVED_HERO_PRIMARY}
              href="#journey-details"
              size="compact"
            >
              Compare the two
            </PublicContactCta>
            <a className={ENGRAVED_HERO_SECONDARY} href="#all-trails">
              All routes
            </a>
          </>
        }
        body="Walk the kora around the mountain over 14 days, or see Kailash and Mansarovar from a chartered flight in two nights."
        // The scene's sky and the picture's top row are already the page blue, and the summit sits
        // high enough that a gradient over it would wash it out.
        fade={false}
        image={{
          alt: "Mount Kailash at dawn above Lake Mansarovar",
          aspect: "2400/1600",
          // A still of the 3D scene itself (kora marker hidden), so the first paint, the
          // reduced-motion view and the live scene show the same mountain.
          mobilePosition: "object-[50%_100%]",
          src: "/images/pilgrimage/trails-kailash-3d.webp",
        }}
        scene={<KailashScene />}
        title="Two ways to Kailash."
        titleId="pilgrimage-title"
      />

      <section aria-label="The two Kailash programmes, dates TBD" className="relative z-10 pb-4">
        <div className={`${PUBLIC_FRAME} -mt-28 sm:-mt-36`}>
          <ul className="mx-auto grid max-w-[64rem] gap-5 md:grid-cols-2 lg:gap-6">
            {routes.map((route) => (
              <RouteCard key={route.id} route={route} />
            ))}
          </ul>
        </div>
      </section>
    </>
  );
}
