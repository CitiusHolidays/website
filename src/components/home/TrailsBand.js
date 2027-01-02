import { ArrowRight } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { PUBLIC_FRAME } from "@/components/ui/publicFrame";
import { cn } from "@/lib/utils";

const TRAILS = [
  {
    detail: "Fourteen days from Kathmandu, climbing to 5,650 metres.",
    title: "Kailash Mansarovar Yatra",
  },
  {
    detail: "Three days from Lucknow, on a chartered flight with a window seat for every guest.",
    title: "Kailash Mansarovar Aerial View Tour",
  },
];

export default function TrailsBand() {
  return (
    <section
      aria-labelledby="home-trails-title"
      className="relative isolate overflow-hidden bg-public-night py-28 text-white lg:py-40"
    >
      <Image
        alt=""
        className="-z-20 object-cover object-[50%_35%]"
        fill
        sizes="100vw"
        src="/gallery/spiritual/golden-kailash.webp"
      />
      <div className="absolute inset-0 -z-10 bg-[linear-gradient(90deg,color-mix(in_oklch,var(--color-public-night)_92%,transparent)_0%,color-mix(in_oklch,var(--color-public-night)_70%,transparent)_45%,color-mix(in_oklch,var(--color-public-night)_10%,transparent)_100%)] max-lg:bg-[linear-gradient(180deg,color-mix(in_oklch,var(--color-public-night)_35%,transparent)_0%,color-mix(in_oklch,var(--color-public-night)_92%,transparent)_70%)]" />
      <div className={cn(PUBLIC_FRAME, "relative")}>
        <div className="max-w-[38rem] max-lg:pt-40">
          <h2
            className="text-balance font-heading font-semibold text-[clamp(min(2.1rem,12.9vw),4.2vw,3.75rem)] leading-[1.02] tracking-[-0.035em]"
            id="home-trails-title"
          >
            Kailash Mansarovar, overland or from the air
          </h2>
          <p className="mt-5 max-w-[32rem] text-pretty text-lg text-white/85 leading-relaxed">
            We arrange the permits, the acclimatisation days and guides trained to spot altitude
            sickness, with oxygen carried throughout the yatra.
          </p>
          <ul className="mt-10 grid grid-cols-1 gap-px overflow-hidden rounded-[var(--radius-public-media)] bg-white/15 sm:grid-cols-2">
            {TRAILS.map((trail) => (
              <li className="bg-public-night/80 p-6" key={trail.title}>
                <h3 className="font-heading font-semibold text-lg leading-snug">{trail.title}</h3>
                <p className="mt-2 text-pretty text-sm text-white/80 leading-relaxed">
                  {trail.detail}
                </p>
              </li>
            ))}
          </ul>
          <Link
            className="group mt-10 inline-flex min-h-14 items-center gap-4 rounded-full bg-public-surface ps-7 pe-2 font-semibold text-public-night transition-transform duration-200 ease-out focus-visible:outline-2 focus-visible:outline-public-orange focus-visible:outline-offset-3 active:scale-[0.98]"
            href="/pilgrimage"
          >
            See Spiritual Trails
            <span className="grid size-10 place-items-center rounded-full bg-public-night text-public-surface transition-transform duration-200 ease-out fine-hover:group-hover:translate-x-0.5">
              <ArrowRight aria-hidden="true" size={18} />
            </span>
          </Link>
        </div>
      </div>
    </section>
  );
}
