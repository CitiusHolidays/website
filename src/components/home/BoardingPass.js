import { Phone } from "lucide-react";
import PaperPlane from "@/components/ui/PaperPlane";
import PublicContactCta from "@/components/ui/PublicContactCta";
import { PUBLIC_FRAME } from "@/components/ui/publicFrame";
import { getPublicOffices } from "@/data/publicContacts";
import { cn } from "@/lib/utils";
import sections from "./sections.module.css";

const AIRPORT = { Bengaluru: "BLR", Kolkata: "CCU", Mumbai: "BOM" };

const OFFICES = getPublicOffices("footer").map((office) => ({
  ...office,
  code: AIRPORT[office.city],
}));

// Keep these two curves in step with the arrive-* keyframes in sections.module.css.
const ROUTES = [
  { d: "M-2 6 C18 8 32 60 44 92", flight: sections.flightOrange, tone: "orange" },
  { d: "M102 2 C82 6 68 56 58 92", flight: sections.flightGreen, tone: "green" },
];

function Arrivals() {
  return (
    <div
      aria-hidden="true"
      className={cn(
        sections.arrivals,
        "pointer-events-none absolute inset-x-0 bottom-full z-[1] h-36 lg:h-48"
      )}
    >
      <svg className="size-full" fill="none" preserveAspectRatio="none" viewBox="0 0 100 100">
        {ROUTES.map((route) => (
          <path
            d={route.d}
            key={route.tone}
            stroke={`var(--color-public-${route.tone})`}
            strokeDasharray="1 9"
            strokeLinecap="round"
            strokeWidth="3"
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </svg>
      {ROUTES.map((route) => (
        <div className={cn(sections.flight, route.flight)} key={route.tone}>
          <div className="absolute size-10 -translate-x-1/2 -translate-y-1/2 lg:size-12">
            <PaperPlane tone={route.tone} />
          </div>
        </div>
      ))}
    </div>
  );
}

export default function BoardingPass() {
  return (
    <section
      aria-labelledby="home-pass-title"
      className="relative overflow-clip bg-public-paper pt-48 pb-24 lg:pt-60 lg:pb-32"
    >
      <div className={cn(PUBLIC_FRAME, "relative")}>
        <div
          className={cn(
            sections.pass,
            "relative grid grid-cols-1 rounded-[2rem] bg-public-surface shadow-[0_30px_80px_-40px_color-mix(in_oklch,var(--color-public-night)_45%,transparent),inset_0_0_0_1px_color-mix(in_oklch,var(--color-public-ink)_8%,transparent)] lg:grid-cols-12"
          )}
        >
          <Arrivals />
          <div className="p-[min(1.75rem,8.75vw)] sm:p-10 lg:col-span-8 lg:p-14">
            <div aria-hidden="true" className="flex items-center gap-4 text-public-muted">
              <span className="font-heading font-semibold text-public-night text-xl tracking-[-0.02em]">
                BOM CCU BLR
              </span>
              <span className="h-px flex-1 border-public-ink/20 border-t border-dashed" />
              <span className="size-6">
                <PaperPlane tone="blue" />
              </span>
            </div>
            <h2
              className="mt-10 max-w-[14ch] text-balance font-heading font-semibold text-[clamp(min(2.4rem,18vw),5.2vw,4.75rem)] text-public-night leading-[0.98] tracking-[-0.045em]"
              id="home-pass-title"
            >
              Tell us where you want to go.
            </h2>
            <p className="mt-6 max-w-[34rem] text-pretty text-lg text-public-muted leading-relaxed">
              Share your dates, your group size and what the trip is for. We reply within two
              business days.
            </p>
            <PublicContactCta className="mt-10 border-public-ink/10">
              Plan your trip
            </PublicContactCta>
          </div>

          <div className="relative border-public-ink/15 border-t border-dashed p-[min(1.75rem,8.75vw)] sm:p-10 lg:col-span-4 lg:border-t-0 lg:border-l lg:p-12">
            <h3 className="font-heading font-semibold text-lg text-public-night">
              Or call the office nearest you
            </h3>
            <ul className="mt-6 grid gap-1">
              {OFFICES.map((office) => (
                <li key={office.id}>
                  <a
                    className="group -mx-3 flex min-h-16 items-center gap-4 rounded-2xl px-3 transition-colors duration-200 ease-out fine-hover:hover:bg-public-paper focus-visible:outline-2 focus-visible:outline-public-orange-ink"
                    href={`tel:${office.dialPhone}`}
                  >
                    <span className="w-14 font-heading font-semibold text-2xl text-public-night tracking-[-0.03em]">
                      {office.code}
                    </span>
                    <span className="flex flex-1 flex-col">
                      <span className="font-medium text-public-night">{office.city}</span>
                      <span className="text-public-muted text-sm tabular-nums">
                        {office.displayPhone}
                      </span>
                    </span>
                    <Phone aria-hidden="true" className="text-public-muted" size={18} />
                  </a>
                </li>
              ))}
            </ul>
            <span aria-hidden="true" className={cn(sections.notch, sections.notchStart)} />
            <span aria-hidden="true" className={cn(sections.notch, sections.notchEnd)} />
          </div>
        </div>
      </div>
    </section>
  );
}
