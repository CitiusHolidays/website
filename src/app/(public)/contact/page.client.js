"use client";

import { Navigation, Phone } from "lucide-react";
import PublicBannerCard, {
  BANNER_CARD_PRIMARY,
  BANNER_CARD_SECONDARY,
  BANNER_CARD_TITLE,
} from "@/components/ui/PublicBannerCard";
import {
  PUBLIC_FRAME,
  PUBLIC_PAPER_TEXTURE,
  PUBLIC_SECTION_TITLE,
} from "@/components/ui/publicFrame";
import { getPublicOffices } from "@/data/publicContacts";
import ContactHero from "./ContactHero";
import OfficeMap from "./OfficeMap";

const offices = getPublicOffices("contact");

/**
 * Each office card carries its own city, engraved in the same wavy line as the hero so the three
 * read as a set. Each is redrawn from a CC0 photograph on Wikimedia Commons: Bengaluru (Vidhana
 * Soudha), Kolkata (Howrah Bridge), and Mumbai (the Taj and the Gateway of India from the harbour).
 */
const OFFICE_BANNERS = {
  bengaluru: "/images/contact/office-bengaluru.png",
  kolkata: "/images/contact/office-kolkata.png",
  mumbai: "/images/contact/office-mumbai.png",
};

const BRIEF_DETAILS = [
  "How many people are travelling, and from which cities",
  "Where you want to go, or a few places you're comparing",
  "Rough dates and what the trip or event is for",
];

function directionsHref(office) {
  const query = encodeURIComponent(`Citius Holidays, ${office.address.contact}`);
  return `https://www.google.com/maps/search/?api=1&query=${query}`;
}

function OfficeCard({ office }) {
  return (
    <PublicBannerCard
      actions={
        <>
          <a className={BANNER_CARD_PRIMARY} href={`tel:${office.dialPhone}`}>
            Call {office.city}
          </a>
          <a
            className={BANNER_CARD_SECONDARY}
            href={directionsHref(office)}
            rel="noopener noreferrer"
            target="_blank"
          >
            <Navigation aria-hidden="true" className="size-4" />
            Directions
            <span className="sr-only">to the {office.city} office (opens Google Maps)</span>
          </a>
        </>
      }
      banner={OFFICE_BANNERS[office.id]}
      title={<h3 className={BANNER_CARD_TITLE}>{office.city}</h3>}
    >
      <address className="mt-2 flex-1 text-pretty text-[0.95rem] text-white/70 not-italic leading-7">
        {office.address.contact}
      </address>
      <a
        className="mt-4 inline-flex items-center gap-2 font-medium text-white tabular-nums transition-colors duration-150 hover:text-citius-orange focus-visible:outline-2 focus-visible:outline-public-orange focus-visible:outline-offset-2"
        href={`tel:${office.dialPhone}`}
      >
        <Phone aria-hidden="true" className="size-4 text-citius-orange" />
        {office.displayPhone}
      </a>
      <OfficeMap office={office} />
    </PublicBannerCard>
  );
}

/**
 * `form` is the enquiry form. The server page fills it so the form alone waits for the URL query (an
 * intent link prefills it); everything else on the page is part of the cached shell.
 */
export default function ContactPage({ form }) {
  return (
    <div className="bg-public-paper text-public-ink">
      <ContactHero />

      <section
        aria-labelledby="offices-title"
        className="relative z-10 scroll-mt-16 pb-6"
        id="offices"
      >
        <div className={`${PUBLIC_FRAME} -mt-28 sm:-mt-32`}>
          <h2 className="sr-only" id="offices-title">
            Our offices
          </h2>
          <ul className="grid gap-5 md:grid-cols-2 lg:grid-cols-3 lg:gap-6">
            {offices.map((office) => (
              <OfficeCard key={office.id} office={office} />
            ))}
          </ul>
        </div>
      </section>

      <section
        aria-labelledby="contact-form-title"
        className="relative isolate scroll-mt-16 overflow-hidden py-20 lg:py-26"
        id="contact-form"
      >
        <div
          aria-hidden="true"
          className={`${PUBLIC_PAPER_TEXTURE} -z-10 [mask-image:linear-gradient(to_bottom,black,transparent_75%)]`}
        />
        <div className={`${PUBLIC_FRAME} grid grid-cols-1 gap-12 lg:grid-cols-12 lg:gap-16`}>
          <div className="lg:sticky lg:top-28 lg:col-span-5 lg:self-start">
            <h2 className={PUBLIC_SECTION_TITLE} id="contact-form-title">
              Send us a brief
            </h2>
            <p className="mt-5 max-w-[44ch] text-pretty text-base text-public-ink/78 leading-7">
              Someone on our team reads every message and replies with a proposal or next steps. A
              few lines is enough to start.
            </p>
            <div className="mt-10 border-public-ink/15 border-t pt-8">
              <h3 className="font-heading font-semibold text-base text-public-night">
                Helpful details to include
              </h3>
              <ul className="mt-4 grid gap-3.5">
                {BRIEF_DETAILS.map((item) => (
                  <li
                    className="flex items-start gap-3 text-public-ink/80 text-sm leading-6"
                    key={item}
                  >
                    <span
                      aria-hidden="true"
                      className="mt-2.5 size-1.5 shrink-0 rounded-full bg-public-orange-ink"
                    />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="rounded-[1.75rem] bg-public-surface p-[min(1.5rem,7.5vw)] shadow-[0_30px_70px_-40px_rgb(15_23_42/0.35)] ring-1 ring-public-ink/8 sm:p-10 lg:col-span-7">
            {form}
          </div>
        </div>
      </section>
    </div>
  );
}
