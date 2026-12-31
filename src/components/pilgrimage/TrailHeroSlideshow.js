import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import PublicContactCta from "@/components/ui/PublicContactCta";
import PublicEngravedHero, {
  ENGRAVED_HERO_PRIMARY,
  ENGRAVED_HERO_SECONDARY,
} from "@/components/ui/PublicEngravedHero";
import { PUBLIC_FRAME } from "@/components/ui/publicFrame";
import { PILGRIMAGE_CONTACT_HREFS } from "@/lib/public/contactIntent";
import { heroSupportingLine, trailArt } from "./trailDetail/trailArt";

/**
 * The trail hero: a flat, layered dawn scene in the same set as the Spiritual Trails hub (the kora
 * path toward Kailash, or the charter flight over the range), with the trail title as the page
 * heading. The departure
 * card that rises over its lower edge lives in the overview section below.
 */
export default function TrailHero({ trail }) {
  const isComingSoon = trail.status === "comingSoon";
  const hasRoute = trail.itinerary?.length > 0;

  return (
    <PublicEngravedHero
      actions={
        <>
          <PublicContactCta
            className={ENGRAVED_HERO_PRIMARY}
            href={PILGRIMAGE_CONTACT_HREFS.enquiry}
            size="compact"
          >
            {isComingSoon ? "Register your interest" : "Request detailed brochure"}
          </PublicContactCta>
          <a
            className={ENGRAVED_HERO_SECONDARY}
            href={hasRoute ? "#trail-route" : "#trail-overview"}
          >
            {hasRoute ? "See the route" : "Read the overview"}
          </a>
        </>
      }
      body={<HeroBody trail={trail} />}
      fade={false}
      image={{ ...trailArt(trail).hero, alt: "" }}
      overlap="-mt-[4vw] sm:-mt-[2vw]"
      title={trail.title}
      titleId="trail-title"
    >
      <div className="absolute inset-x-0 top-[5.25rem] z-20 sm:top-24">
        <div className={PUBLIC_FRAME}>
          <Link
            className="inline-flex min-h-11 items-center gap-2 rounded-sm font-medium text-sm text-white/85 transition-colors duration-150 hover:text-white focus-visible:outline-2 focus-visible:outline-white focus-visible:outline-offset-2"
            href="/pilgrimage#all-trails"
          >
            <ArrowLeft aria-hidden="true" className="size-4" />
            All spiritual trails
          </Link>
        </div>
      </div>
    </PublicEngravedHero>
  );
}

// The tagline reads after the title (DESIGN.md: no label above a heading).
function HeroBody({ trail }) {
  const line = heroSupportingLine(trail);
  return (
    <>
      {trail.tagline ? (
        <span className="block font-heading font-medium text-citius-orange">{trail.tagline}</span>
      ) : null}
      {trail.season ? (
        <span className="mt-2 mb-1 inline-flex rounded-full border border-white/45 px-3 py-0.5 font-medium text-sm text-white">
          {trail.season}
        </span>
      ) : null}
      {trail.status === "comingSoon" ? (
        <span className="mb-1 inline-flex rounded-full border border-white/45 px-3 py-0.5 font-medium text-sm text-white">
          Coming soon
        </span>
      ) : null}
      {line ? <span className="mt-2 block">{line}</span> : null}
    </>
  );
}
