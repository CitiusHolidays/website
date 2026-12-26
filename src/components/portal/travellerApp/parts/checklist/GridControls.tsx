// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { ChevronLeft } from "lucide-react";
import { PortalViewToggle } from "@/components/portal/PortalViewToggle";
import { Select } from "@/components/ui/application-select";
import { PartNotice } from "../../PartNotice";
import { figure } from "./checklistWords";
import { ALL_GROUPS, type Who } from "./gridData";
import { allGroups, groupName } from "./groupChoice";
import type { Travellers } from "./useTravellers";

const MOST_TABS = 3;

export type PhoneView = "items" | "travellers";
const PHONE_VIEWS = [
  { label: "By traveller", value: "travellers" },
  { label: "By item", value: "items" },
] as const;

/** Whose travellers are listed. A trip in one group has nothing to choose. */
function GroupChoice({ travellers }: { travellers: Travellers }) {
  const { group, groups, setGroup } = travellers;
  if (groups.length < 2) {
    return null;
  }
  const options = [
    { label: allGroups(travellers), value: ALL_GROUPS },
    ...groups.map((code) => ({ label: groupName(code), value: code })),
  ];
  return options.length > MOST_TABS ? (
    <Select
      aria-label="Group"
      className="portal-field w-48"
      onValueChange={setGroup}
      options={options}
      value={group}
    />
  ) : (
    <PortalViewToggle fill label="Group" onChange={setGroup} options={options} value={group} />
  );
}

function WhoChoice({ travellers }: { travellers: Travellers }) {
  const { counts, setWho, who } = travellers;
  const options: { label: string; value: Who }[] = [
    { label: `Behind ${figure(counts.behind)}`, value: "behind" },
    { label: `Everyone ${figure(counts.everyone)}`, value: "everyone" },
  ];
  return (
    <PortalViewToggle fill label="Travellers" onChange={setWho} options={options} value={who} />
  );
}

/** Above the rows: some of them did not come. */
export function MissingNotice({ travellers }: { travellers: Travellers }) {
  return travellers.failed ? (
    <PartNotice title="Some travellers could not be read" urgent>
      They are missing below. Open this page again.
    </PartNotice>
  ) : null;
}

/**
 * The order changed underneath. It comes after everything else and stays at the foot of the window,
 * so that no row moves away under the pointer when another person or a traveller ticks something.
 */
export function OrderNotice({ travellers }: { travellers: Travellers }) {
  return travellers.moved ? (
    <div className="portal-bulk-bar sticky bottom-0 z-20 mt-3 pb-4 lg:bottom-(--portal-panel-inset)">
      <p className="mx-auto flex w-fit max-w-full items-center gap-3 rounded-xl border border-brand-border bg-white py-2.5 pr-2.5 pl-4 text-brand-dark text-sm shadow-portal max-md:w-full max-md:justify-between">
        <span role="status">Who is most behind has changed.</span>
        <button
          className="portal-quiet-btn mr-0! shrink-0"
          onClick={travellers.sortAgain}
          type="button"
        >
          Sort again
        </button>
      </p>
    </div>
  ) : null;
}

export function ListEnd({ travellers }: { travellers: Travellers }) {
  const { ids, showMore, shown } = travellers;
  if (shown.length === ids.length) {
    return null;
  }
  return (
    <p className="mt-3 text-brand-muted text-sm tabular-nums">
      {figure(shown.length)} of {figure(ids.length)} shown.{" "}
      <button className="portal-quiet-btn mr-0!" onClick={showMore} type="button">
        Show more
      </button>
    </p>
  );
}

export function NobodyListed({ travellers }: { travellers: Travellers }) {
  const { counts, setWho } = travellers;
  return (
    <div className="border-brand-border border-t py-8 text-center text-sm">
      {counts.everyone > 0 ? (
        <>
          <p className="font-medium text-brand-dark">Nobody is behind</p>
          <p className="mt-1 text-brand-muted">
            Everyone has done what was due. What is due later is still to do.
          </p>
          <button
            className="portal-small-btn mt-4"
            onClick={() => setWho("everyone")}
            type="button"
          >
            Show everyone
          </button>
        </>
      ) : (
        <p className="text-brand-muted">
          Nobody travels here yet. People are listed once they are added to the Job Card.
        </p>
      )}
    </div>
  );
}

/** Beside the title: on a phone how to read the list, then who is in it. */
export function GridControls({
  inItem,
  listing,
  onBack,
  onView,
  phone,
  travellers,
  view,
}: {
  /** One item is open on a phone. */
  inItem: boolean;
  /** Travellers are listed, so who is among them can be chosen. */
  listing: boolean;
  onBack: () => void;
  onView: (view: PhoneView) => void;
  phone: boolean;
  travellers: Travellers;
  view: PhoneView;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3 max-md:grid max-md:w-full max-md:gap-2">
      {phone ? (
        <PortalViewToggle
          fill
          label="How to read it"
          onChange={onView}
          options={PHONE_VIEWS}
          value={view}
        />
      ) : null}
      {phone && inItem ? (
        <button
          className="portal-quiet-btn -ml-2 justify-self-start"
          onClick={onBack}
          type="button"
        >
          <ChevronLeft aria-hidden size={16} />
          All items
        </button>
      ) : null}
      {listing ? (
        <>
          <WhoChoice travellers={travellers} />
          {phone ? null : <GroupChoice travellers={travellers} />}
        </>
      ) : null}
    </div>
  );
}
