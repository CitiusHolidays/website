"use client";

import { MountainSnow, Plane } from "lucide-react";
import AnimatedSection from "@/components/layout/AnimatedSection";
import {
  PUBLIC_FRAME,
  PUBLIC_PAPER_TEXTURE,
  PUBLIC_SECTION_TITLE,
} from "@/components/ui/publicFrame";
import { cn } from "@/lib/utils";

const comparisonData = [
  {
    aerial: "2N/3D",
    aerialDesc: "Weekend retreat",
    label: "Duration",
    yatra: "14 Days",
    yatraDesc: "Complete immersion",
  },
  {
    aerial: "32,000 ft (flight)",
    aerialDesc: "Comfortable altitude",
    label: "Max Altitude",
    yatra: "5,650m (trek)",
    yatraDesc: "Physical challenge",
  },
  {
    aerial: "Minimal - Road & air",
    aerialDesc: "No walking required",
    label: "Physical Effort",
    yatra: "High - Trekking",
    yatraDesc: "3 days of Kora",
  },
  {
    aerial: "Seniors, families, busy professionals",
    aerialDesc: "All ages welcome",
    label: "Ideal For",
    yatra: "Fit yatris, adventurers",
    yatraDesc: "Ages 15-70, fit",
  },
  {
    aerial: "Aerial darshan + Temple",
    aerialDesc: "Divine sight from sky",
    label: "Experience",
    yatra: "Full Kora + Lake dip",
    yatraDesc: "Complete pilgrimage",
  },
];

function ColumnHead({ icon: Icon, children }) {
  return (
    <th className="px-4 pt-7 pb-5 text-left align-bottom sm:px-6" scope="col">
      <span className="flex items-center gap-3">
        <span
          aria-hidden="true"
          className="grid size-10 shrink-0 place-items-center rounded-full bg-citius-orange"
        >
          <Icon className="size-5 text-public-night" strokeWidth={2} />
        </span>
        <span className="font-heading font-semibold text-lg text-white tracking-[-0.02em]">
          {children}
        </span>
      </span>
    </th>
  );
}

function ComparisonTable() {
  return (
    <div className="mt-12 hidden overflow-x-auto rounded-[1.75rem] bg-public-night text-white shadow-[0_36px_70px_-34px_rgb(4_12_48/0.55)] ring-1 ring-white/8 sm:block lg:mt-16">
      <table className="w-full min-w-[36rem] border-collapse text-left">
        <caption className="sr-only">14-Day Yatra compared with the 2N/3D Aerial programme</caption>
        <thead>
          <tr className="border-white/12 border-b">
            <th className="w-[24%] px-4 pt-7 pb-5 sm:px-6" scope="col">
              <span className="sr-only">Feature</span>
            </th>
            <ColumnHead icon={MountainSnow}>14-Day Yatra</ColumnHead>
            <ColumnHead icon={Plane}>2N/3D Aerial</ColumnHead>
          </tr>
        </thead>
        <tbody>
          {comparisonData.map((row) => (
            <tr className="border-white/8 border-b align-top last:border-b-0" key={row.label}>
              <th className="px-4 py-5 font-medium text-sm text-white/60 sm:px-6" scope="row">
                {row.label}
              </th>
              <td className="px-4 py-5 sm:px-6">
                <p className="font-medium text-white">{row.yatra}</p>
                <p className="mt-1 text-sm text-white/60">{row.yatraDesc}</p>
              </td>
              <td className="px-4 py-5 sm:px-6">
                <p className="font-medium text-white">{row.aerial}</p>
                <p className="mt-1 text-sm text-white/60">{row.aerialDesc}</p>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Phones get the same rows as stacked pairs, so nothing scrolls sideways. */
function ComparisonStack() {
  return (
    <div className="mt-10 rounded-[1.75rem] bg-public-night p-5 text-white shadow-[0_36px_70px_-34px_rgb(4_12_48/0.55)] sm:hidden">
      <div aria-hidden="true" className="grid grid-cols-2 gap-4 border-white/12 border-b pb-4">
        <p className="flex items-center gap-2 font-heading font-semibold text-sm">
          <MountainSnow className="size-4 text-citius-orange" />
          14-Day Yatra
        </p>
        <p className="flex items-center gap-2 font-heading font-semibold text-sm">
          <Plane className="size-4 text-citius-orange" />
          2N/3D Aerial
        </p>
      </div>
      <dl>
        {comparisonData.map((row) => (
          <div className="border-white/8 border-b py-4 last:border-b-0 last:pb-0" key={row.label}>
            <dt className="font-medium text-white/60 text-xs">{row.label}</dt>
            <dd className="mt-2 grid grid-cols-2 gap-4">
              <p>
                <span className="sr-only">14-Day Yatra: </span>
                <span className="block font-medium text-sm">{row.yatra}</span>
                <span className="mt-0.5 block text-white/60 text-xs">{row.yatraDesc}</span>
              </p>
              <p>
                <span className="sr-only">2N/3D Aerial: </span>
                <span className="block font-medium text-sm">{row.aerial}</span>
                <span className="mt-0.5 block text-white/60 text-xs">{row.aerialDesc}</span>
              </p>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export default function JourneyComparison({ className }) {
  return (
    <AnimatedSection
      aria-labelledby="journey-comparison-title"
      className={cn(
        "relative isolate overflow-hidden bg-public-paper py-20 text-public-ink lg:py-26",
        className
      )}
    >
      <div
        aria-hidden="true"
        className={`${PUBLIC_PAPER_TEXTURE} -z-10 [mask-image:linear-gradient(to_bottom,transparent,black_20%,black_70%,transparent)]`}
      />
      <div className={PUBLIC_FRAME}>
        <div className="grid gap-6 lg:grid-cols-12 lg:items-end">
          <h2 className={`${PUBLIC_SECTION_TITLE} lg:col-span-6`} id="journey-comparison-title">
            How the two compare
          </h2>
          <p className="max-w-[48ch] text-pretty text-base text-public-ink/78 leading-7 lg:col-span-5 lg:col-start-8">
            Both reach Mount Kailash and Lake Mansarovar. The difference is how many days you have,
            how much walking you can do, and how you travel. The mountain itself is never climbed;
            it is approached on foot or seen from the air.
          </p>
        </div>

        <ComparisonTable />
        <ComparisonStack />
      </div>
    </AnimatedSection>
  );
}
