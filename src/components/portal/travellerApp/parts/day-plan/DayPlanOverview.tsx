// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import type { ReactNode } from "react";
import { PartFrame } from "../../PartFrame";
import { PlanState } from "../../PlanVersions";
import { usePartPlace } from "../../partPlace";
import { goToTravellerApp } from "../../useTravellerAppAddress";
import { DayPlanScreen } from "./DayPlanScreen";
import { dayPlanHref, type PlanView } from "./dayPlanAddress";
import { PlanChanges } from "./PlanChanges";
import { planKey, type ServerPlan } from "./planDesk";
import { planName, plural, readersOf } from "./planWords";
import { firstDayKey, type ShownPlan, screenDay } from "./shownPlan";

function PlanRow({
  children,
  name,
  onOpen,
  words,
}: {
  children: ReactNode;
  name: string;
  onOpen: () => void;
  words: string;
}) {
  return (
    <li className="border-brand-border border-t first:border-t-0">
      <button
        className="portal-press flex min-h-14 w-full items-center justify-between gap-4 rounded-md py-3 text-left text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-citius-blue"
        onClick={onOpen}
        type="button"
      >
        <span className="min-w-0">
          <span className="block font-medium text-brand-dark">{name}</span>
          <span className="block text-[length:var(--portal-meta-size)] text-brand-muted">
            {words}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-3 text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
          {children}
        </span>
      </button>
    </li>
  );
}

function rowWords({ follows, server }: ShownPlan, plans: readonly ServerPlan[]) {
  if (follows) {
    return "Uses the trip's plan";
  }
  return server.published ? `Read by ${readersOf(server, plans)}` : "Nobody reads it yet";
}

function helpWords({ plan, server, text }: ShownPlan) {
  const { published } = server;
  if (text !== null) {
    return "Travellers read a text from before day plans.";
  }
  if (!published) {
    return 'Travellers see "no plan yet".';
  }
  return `${plural(plan.days.length, "day")}. Travellers read version ${published.version}.`;
}

/** The day plan beside the list of parts: where each plan stands, and the way in to write them. */
export function DayPlanOverview({
  all,
  plans,
  trip,
  view,
}: {
  all: readonly ShownPlan[];
  plans: readonly ServerPlan[];
  trip: ShownPlan;
  view: PlanView;
}) {
  const { jobCardId } = usePartPlace();
  const open = (group: string) => goToTravellerApp(dayPlanHref(jobCardId, { group, view }));
  const changes = trip.changes ?? [];
  return (
    <PartFrame
      help={helpWords(trip)}
      main={{ id: "open", label: "Open the day plan", onSelect: () => open("trip") }}
      phone={
        <DayPlanScreen
          changed={trip.editing ? null : trip.changeNote}
          day={trip.text !== null && !trip.editing ? null : screenDay(trip.plan, firstDayKey(trip))}
          text={trip.editing ? null : trip.text}
        />
      }
    >
      <ul className="-mt-3">
        {all.map((shown) => {
          const { follows, reading, server } = shown;
          return (
            <PlanRow
              key={planKey(server)}
              name={planName(server)}
              onOpen={() => open(planKey(server))}
              words={rowWords(shown, plans)}
            >
              {server.published ? <span>Version {server.published.version}</span> : null}
              {follows ? null : <PlanState reading={reading} />}
            </PlanRow>
          );
        })}
      </ul>
      {changes.length > 0 ? (
        <section className="mt-7">
          <h4 className="font-semibold text-brand-dark text-sm">Changed in the draft</h4>
          <PlanChanges changes={changes} />
        </section>
      ) : null}
    </PartFrame>
  );
}
