import PublicContactCta from "@/components/ui/PublicContactCta";
import PublicEngravedHero, {
  ENGRAVED_HERO_PRIMARY,
  ENGRAVED_HERO_SECONDARY,
} from "@/components/ui/PublicEngravedHero";

/**
 * The contact hero: a lake in Kashmir, redrawn from our own photograph as a wavy-line engraving in
 * Citius blue. The office cards rise over the lake's lower edge.
 */
export default function ContactHero() {
  return (
    <PublicEngravedHero
      actions={
        <>
          <PublicContactCta className={ENGRAVED_HERO_PRIMARY} href="#contact-form" size="compact">
            Write to us
          </PublicContactCta>
          <a className={ENGRAVED_HERO_SECONDARY} href="#offices">
            Find an office
          </a>
        </>
      }
      body="Tell us your dates, group size, and destination, or call the office nearest you. We reply within two business days."
      image={{
        aspect: "2400/1667",
        mobilePosition: "object-[62%_100%]",
        src: "/images/contact/dal-lake-etching.png",
      }}
      title="Get in touch."
      titleId="contact-title"
    />
  );
}
