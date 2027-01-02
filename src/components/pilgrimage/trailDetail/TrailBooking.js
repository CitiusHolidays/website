import { ArrowRight, ExternalLink } from "lucide-react";
import Link from "next/link";
import PublicContactCta from "@/components/ui/PublicContactCta";
import { ENGRAVED_HERO_PRIMARY, ENGRAVED_HERO_SECONDARY } from "@/components/ui/PublicEngravedHero";
import { PUBLIC_DOODLE_LAYER, PUBLIC_FRAME } from "@/components/ui/publicFrame";
import { PILGRIMAGE_CONTACT_HREFS } from "@/lib/public/contactIntent";

// Coming-soon trails have no departures yet, so their closing call is to register interest.
function bookingCopy({ isAerial, isComingSoon }) {
  if (isComingSoon) {
    return {
      action: "Register your interest",
      body: "Departures are not published yet. Tell us you are interested and we will contact you first.",
      title: "Hear first when dates open",
    };
  }
  return {
    action: "Request detailed brochure",
    body: isAerial
      ? "Limited seats per charter. Book early for preferred dates."
      : "Multiple departure batches June–September, dates TBD. Early registration recommended.",
    title: "Book your place",
  };
}

const OPTION_CLASS =
  "group flex h-full items-center justify-between gap-6 rounded-2xl bg-white/6 p-5 ring-1 ring-white/12 transition-colors duration-200 fine-hover:hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-public-orange focus-visible:outline-offset-3 sm:p-6";

function BookingOption({ option }) {
  const isExternal = option.href.startsWith("http");
  const inner = (
    <>
      <span>
        <span className="block font-heading font-semibold text-lg text-white">{option.label}</span>
        {option.note ? (
          <span className="mt-1 block text-sm text-white/65 leading-relaxed">{option.note}</span>
        ) : null}
      </span>
      <span
        aria-hidden="true"
        className="grid size-10 shrink-0 place-items-center rounded-full bg-citius-blue text-white ring-1 ring-white/20"
      >
        {isExternal ? <ExternalLink className="size-4" /> : <ArrowRight className="size-4" />}
      </span>
    </>
  );
  if (isExternal) {
    return (
      <a className={OPTION_CLASS} href={option.href} rel="noopener noreferrer" target="_blank">
        {inner}
      </a>
    );
  }
  return (
    <Link className={OPTION_CLASS} href={option.href}>
      {inner}
    </Link>
  );
}

/** The closing band on Citius blue: the main enquiry, a callback, and the trail's booking options. */
export default function TrailBooking({ trail }) {
  const isComingSoon = trail.status === "comingSoon";
  const copy = bookingCopy({ isAerial: trail.layoutVariant === "aerial", isComingSoon });
  const options = trail.bookingOptions ?? [];

  return (
    <section
      aria-labelledby="trail-booking-title"
      className="relative isolate overflow-hidden bg-[#102a83] py-20 text-white lg:py-28"
      id="trail-booking"
    >
      <div aria-hidden="true" className={`${PUBLIC_DOODLE_LAYER} -z-10 opacity-60`} />
      <div
        className={`${PUBLIC_FRAME} grid grid-cols-1 gap-12 lg:grid-cols-12 lg:items-center lg:gap-16`}
      >
        <div className="lg:col-span-6">
          <h2
            className="text-balance font-heading font-semibold text-[clamp(min(2rem,12.6vw),4vw,3.5rem)] leading-[1.04] tracking-[-0.035em]"
            id="trail-booking-title"
          >
            {copy.title}
          </h2>
          <p className="mt-5 max-w-xl text-pretty text-lg text-white/80 leading-relaxed">
            {copy.body}
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <PublicContactCta
              className={ENGRAVED_HERO_PRIMARY}
              href={PILGRIMAGE_CONTACT_HREFS.enquiry}
              size="compact"
            >
              {copy.action}
            </PublicContactCta>
            <Link className={ENGRAVED_HERO_SECONDARY} href={PILGRIMAGE_CONTACT_HREFS.callback}>
              Request a callback
            </Link>
          </div>
        </div>
        {options.length > 0 ? (
          <ul className="grid gap-3 lg:col-span-6">
            {options.map((option) => (
              <li key={`${option.href}-${option.label}`}>
                <BookingOption option={option} />
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </section>
  );
}
