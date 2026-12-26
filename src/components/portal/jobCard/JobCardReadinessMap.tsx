import Link from "next/link";
import type { buildJobCardCommandCenter } from "@/lib/portal/jobCardCommandCenter";
import { JobCardSection } from "./JobCardSection";
import type { CountList } from "./jobCardPageModel";

type ReadinessSection = ReturnType<typeof buildJobCardCommandCenter>["readinessSections"][number];

/** The counts of each part of the trip, each with a way to the list it counts. */
export default function JobCardReadinessMap({
  lists,
  sections,
}: {
  lists: Map<string, CountList>;
  sections: ReadinessSection[];
}) {
  return (
    <JobCardSection id="readiness" title="Readiness">
      <ul className="grid @2xl:grid-cols-2 gap-x-10 gap-y-4">
        {sections.map(({ complete, done, key, label, percent, total }) => {
          const to = lists.get(key);
          return (
            <li key={key}>
              <div className="flex min-h-7 items-center justify-between gap-3 text-sm">
                {to ? (
                  <Link
                    aria-label={`${label}: open ${to.list} of this Job Card`}
                    className="-my-2.5 flex min-h-11 items-center font-medium text-citius-blue hover:underline"
                    href={to.href}
                    prefetch={false}
                  >
                    {label}
                  </Link>
                ) : (
                  <span className="text-brand-dark">{label}</span>
                )}
                <span className="text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
                  {done} of {total}
                </span>
              </div>
              <div aria-hidden="true" className="mt-1 h-1 rounded-full bg-brand-light">
                <div
                  className={`h-full rounded-full ${complete ? "bg-portal-success" : "bg-brand-muted"}`}
                  style={{ width: `${Math.min(percent, 100)}%` }}
                />
              </div>
            </li>
          );
        })}
      </ul>
    </JobCardSection>
  );
}
