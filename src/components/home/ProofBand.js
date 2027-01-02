import { PUBLIC_FRAME } from "@/components/ui/publicFrame";
import { PUBLIC_COMPANY_STATS } from "@/data/publicCompanyFacts";
import { cn } from "@/lib/utils";
import sections from "./sections.module.css";

const numberFormat = new Intl.NumberFormat("en-IN");

const stat = (label) => PUBLIC_COMPANY_STATS.find((item) => item.label === label)?.value;

const FIGURES = [
  { label: "years planning trips", value: stat("Years in Business") },
  { label: "destinations we have planned for", value: stat("Global Destinations") },
  { label: "corporate partners", value: stat("Corporate Partners") },
];

// The same four awards the current home page shows; each gets its own stamp outline and ink.
const AWARDS = [
  { stamp: "ring", title: "National Tourism Award", years: ["2017-18"] },
  { stamp: "frame", title: "Dubai MICE Silver Award", years: ["2023-24"] },
  { stamp: "oval", title: "Thailand MICE Award", years: ["2022-23", "2023-24"] },
  { stamp: "octagon", title: "Hong Kong Top MICE Agent Awards", years: ["2017"] },
];

function Guilloche() {
  return (
    <svg aria-hidden="true" className={sections.guilloche} focusable="false">
      <defs>
        <pattern height="28" id="home-guilloche" patternUnits="userSpaceOnUse" width="56">
          <path d="M0 14 C14 0 28 28 42 14 S56 0 56 14" fill="none" strokeWidth="0.8" />
          <path d="M0 21 C14 7 28 35 42 21 S56 7 56 21" fill="none" strokeWidth="0.6" />
          <path d="M0 7 C14 -7 28 21 42 7 S56 -7 56 7" fill="none" strokeWidth="0.6" />
        </pattern>
      </defs>
      <rect fill="url(#home-guilloche)" height="100%" width="100%" />
    </svg>
  );
}

function Stamp({ award }) {
  return (
    <li className={cn(sections.stamp, sections[award.stamp])}>
      {award.stamp === "octagon" ? (
        <svg
          aria-hidden="true"
          className={sections.octagonLine}
          focusable="false"
          preserveAspectRatio="none"
          viewBox="0 0 100 100"
        >
          <polygon
            fill="none"
            points="30,2 70,2 98,30 98,70 70,98 30,98 2,70 2,30"
            strokeWidth="2.4"
            vectorEffect="non-scaling-stroke"
          />
          <polygon
            fill="none"
            points="32,8 68,8 92,32 92,68 68,92 32,92 8,68 8,32"
            strokeDasharray="2 3"
            strokeWidth="1"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      ) : null}
      <span className={sections.stampTitle}>{award.title}</span>
      <span className={sections.stampYears}>
        {award.years.map((year) => (
          <span key={year}>{year}</span>
        ))}
      </span>
    </li>
  );
}

export default function ProofBand() {
  const travellers = numberFormat.format(stat("Travellers Served"));
  return (
    <section
      aria-labelledby="home-proof-title"
      className="relative isolate overflow-hidden bg-public-night py-24 text-white lg:py-36"
      id="home-awards"
    >
      <div
        aria-hidden="true"
        className="absolute inset-0 -z-10 bg-[radial-gradient(60%_70%_at_78%_45%,color-mix(in_oklch,var(--color-public-blue)_70%,transparent),transparent_70%),radial-gradient(40%_40%_at_10%_100%,color-mix(in_oklch,var(--color-public-blue)_35%,transparent),transparent_70%)]"
      />
      <div
        className={cn(
          PUBLIC_FRAME,
          "grid grid-cols-1 gap-16 lg:grid-cols-12 lg:items-center lg:gap-10"
        )}
      >
        <div className="lg:col-span-5">
          <h2
            className="max-w-[15ch] text-balance font-heading font-semibold text-[clamp(min(2.1rem,17.9vw),4.4vw,4rem)] leading-[1.02] tracking-[-0.04em]"
            id="home-proof-title"
          >
            <span className="text-public-orange">{travellers}</span> travellers have gone with us.
          </h2>
          <dl className="mt-10 border-white/15 border-t">
            {FIGURES.map((figure) => (
              <div
                className="flex items-baseline gap-5 border-white/15 border-b py-4"
                key={figure.label}
              >
                <dt className="sr-only">{figure.label}</dt>
                <dd className="w-24 shrink-0 font-heading font-semibold text-[clamp(1.9rem,3vw,2.5rem)] tabular-nums leading-none tracking-[-0.03em]">
                  {figure.value}
                </dd>
                <dd aria-hidden="true" className="text-white/75">
                  {figure.label}
                </dd>
              </div>
            ))}
          </dl>
          <h3 className="mt-12 font-heading font-semibold text-xl tracking-[-0.02em]">
            Recognised at home and abroad
          </h3>
          <p className="mt-3 max-w-[30rem] text-pretty text-white/75 leading-relaxed">
            Our MICE and travel work has won awards in India, Dubai, Thailand and Hong Kong,
            including the Thailand MICE Award in consecutive years.
          </p>
        </div>

        <div className="lg:col-span-7 lg:col-start-6">
          <div className={sections.passport}>
            <div aria-hidden="true" className={sections.pages}>
              <div className={sections.page}>
                <Guilloche />
              </div>
              <div className={sections.page}>
                <Guilloche />
              </div>
              <div className={sections.spine} />
            </div>
            <ul aria-label="Awards" className={sections.stamps}>
              {AWARDS.map((award) => (
                <Stamp award={award} key={award.title} />
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}
