import { UserRound } from "lucide-react";
import PublicContactCta from "@/components/ui/PublicContactCta";
import PublicPhotoHero from "@/components/ui/PublicPhotoHero";
import { MICE_PROPOSAL_CONTACT_HREF } from "@/lib/public/contactIntent";
import DubaiScene from "./DubaiScene";

/**
 * The MICE hero shows the thing a client gets back. Dubai at night across the water (a generated
 * painting, so it claims no real trip) fills the screen; a sample proposal for Dubai sits low in the
 * centre with the headline under it.
 * The card borrows the customer app's trip plan: title and meta, then one numbered stop per day
 * joined by a hairline. Pricing follows the CRM (land, airfare and visa per person). The figures are
 * illustrative.
 */

// On short screens (a 1000×600 laptop window) the full card pushes the headline and the button
// below the fold, so the card keeps two days and the per-person price and drops the rest.
const SHORT_SCREEN_HIDDEN = "[@media(max-height:760px)]:hidden";

const ITINERARY = [
  { day: 1, plan: "Arrive, evening cruise on the Marina" },
  { day: 2, plan: "Old Dubai by abra, then the Burj Khalifa" },
  { day: 3, plan: "Desert drive and dinner at a camp" },
];

const COSTS = [
  { amount: "₹60,000", label: "Land" },
  { amount: "₹32,000", label: "Airfare" },
  { amount: "₹6,000", label: "Visa" },
];

function PlanTimeline() {
  return (
    <ol className="mt-4">
      {ITINERARY.map((step) => (
        <li className={`flex gap-3 ${step.day > 2 ? SHORT_SCREEN_HIDDEN : ""}`} key={step.day}>
          <div aria-hidden="true" className="flex w-6 shrink-0 flex-col items-center">
            <span className="grid size-6 place-items-center rounded-full border-2 border-white/80 font-semibold text-[11px] tabular-nums">
              {step.day}
            </span>
            <span className="my-1 w-px flex-1 bg-white/22" />
          </div>
          <div className="pb-3.5">
            <p className="font-semibold leading-6">Day {step.day}</p>
            <p className="text-white/70 leading-5">{step.plan}</p>
          </div>
        </li>
      ))}
      <li className={`flex items-center gap-3 ${SHORT_SCREEN_HIDDEN}`}>
        <span
          aria-hidden="true"
          className="size-6 shrink-0 rounded-full border-2 border-white/35 border-dashed"
        />
        <p className="text-white/50">3 more days, then the flight home</p>
      </li>
    </ol>
  );
}

function ProposalCard() {
  return (
    <figure className="public-enter mx-auto w-full max-w-[20rem] rounded-[1.5rem] bg-[#121726]/86 p-4 pb-12 text-left text-[13px] text-white shadow-[0_40px_90px_-30px_rgb(0_0_0/0.8)] ring-1 ring-white/12 backdrop-blur-xl [--public-enter-delay:60ms] [mask-image:linear-gradient(to_bottom,black_90%,transparent)]">
      <figcaption className="sr-only">The kind of proposal we send back.</figcaption>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <p className="font-heading font-semibold text-xl leading-tight tracking-[-0.02em]">Dubai</p>
        <span className="shrink-0 rounded-full bg-white/12 px-2.5 py-0.5 font-medium text-[11px] text-white leading-4 ring-1 ring-white/25">
          Sample prices
        </span>
      </div>
      <p className="mt-1 text-white/55 text-xs">5 nights · 30 travellers · from Mumbai</p>

      <PlanTimeline />

      <dl className="mt-4 rounded-xl bg-citius-orange/14 px-3 py-2.5">
        {/* The price goes under its name once enlarged text has no room for both on one line. */}
        <div className="flex flex-wrap items-baseline justify-between gap-x-2">
          <dt className="font-medium text-citius-orange">Per person</dt>
          <dd className="font-heading font-semibold text-base text-citius-orange tabular-nums">
            ₹98,000
          </dd>
        </div>
        <div
          className={`mt-1 flex flex-wrap gap-x-2.5 text-[11px] text-white/55 ${SHORT_SCREEN_HIDDEN}`}
        >
          {COSTS.map((row) => (
            <div className="flex gap-1" key={row.label}>
              <dt>{row.label}</dt>
              <dd className="tabular-nums">{row.amount}</dd>
            </div>
          ))}
        </div>
      </dl>

      <p
        className={`mt-3 flex items-center gap-2 text-[11px] text-white/55 ${SHORT_SCREEN_HIDDEN}`}
      >
        <UserRound aria-hidden="true" className="size-3 text-citius-lime" />A tour manager travels
        with the group
      </p>
    </figure>
  );
}

export default function MiceHero() {
  return (
    <PublicPhotoHero
      action={
        <PublicContactCta
          className="public-enter mt-7 border-citius-orange bg-citius-orange text-public-night [--public-enter-delay:120ms] fine-hover:hover:border-[#ffa53d] fine-hover:hover:bg-[#ffa53d]"
          href={MICE_PROPOSAL_CONTACT_HREF}
          size="compact"
        >
          Request a proposal
        </PublicContactCta>
      }
      image={{ alt: "", src: "/images/mice/dubai-waterfront.webp" }}
      muted="We'll send back the plan."
      scene={<DubaiScene />}
      title="Tell us the trip."
      titleId="mice-title"
    >
      <ProposalCard />
    </PublicPhotoHero>
  );
}
