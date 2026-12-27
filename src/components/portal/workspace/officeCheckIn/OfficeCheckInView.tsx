"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import {
  canClockOutLate,
  DEFAULT_OFFICE_TIME_ZONE,
  LATE_CLOCK_OUT_MS,
} from "@convex/crm/officeCheckInVerification";
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { PortalViewToggle } from "@/components/portal/PortalViewToggle";
import { isExactAdmin } from "@/components/portal/settings/operationalControlViewModel";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { useTrackedQuery as useQuery } from "@/lib/portal/trackedConvexSubscriptions";
import { Panel } from "../portalWorkspaceListUi";
import {
  OPERATION_REFERENCE_TICK_MS,
  useActiveOperationReferenceNow,
} from "../usePortalReferenceClock";
import { MyDayPanel } from "./MyDayPanel";
import { OfficeSetupPanel } from "./OfficeSetupPanel";
import type { MyCheckInStatus, OfficeCheckInAccess, TeamDayRow } from "./officeCheckInTypes";
import { TeamDayPanel } from "./TeamDayPanel";
import { TeamRecordDialog, type TeamRecordDialogTarget } from "./TeamRecordDialogs";

/**
 * The status query takes a reference time so it re-runs as the day moves; the
 * server reads its own clock for the office day and late clock-out cutoff.
 * Rounding elapsed time from mount keeps the subscription argument stable
 * between ticks while a fresh mount starts its own five-minute bucket instead
 * of reusing an earlier visit's cached result.
 */
const REFERENCE_QUANTUM_MS = 5 * 60 * 1000;

interface ServerClockAnchor {
  monotonicAt: number;
  serverAtAnchor: number;
}

interface ServerClockState {
  anchor: ServerClockAnchor | null;
  deliveredServerNow: number | null;
  effectiveServerNow: number | null;
  sourceTick: number;
}

const EMPTY_SERVER_CLOCK: ServerClockState = {
  anchor: null,
  deliveredServerNow: null,
  effectiveServerNow: null,
  sourceTick: 0,
};

function monotonicNow() {
  const clock = globalThis.performance;
  return clock === undefined || clock.now === undefined ? Date.now() : clock.now();
}

function createServerClockStore() {
  let state: ServerClockState = EMPTY_SERVER_CLOCK;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) {
      listener();
    }
  };
  return {
    getServerSnapshot: () => null,
    getSnapshot: () => state.effectiveServerNow,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    sync: (active: boolean, deliveredServerNow: number | undefined, tick: number) => {
      if (!active) {
        if (state !== EMPTY_SERVER_CLOCK) {
          state = EMPTY_SERVER_CLOCK;
          notify();
        }
        return;
      }
      const monotonicAt = monotonicNow();
      let { anchor } = state;
      let delivered = state.deliveredServerNow;
      if (deliveredServerNow !== undefined && deliveredServerNow !== delivered) {
        if (anchor === null) {
          anchor = { monotonicAt, serverAtAnchor: deliveredServerNow };
        } else {
          const previousEffective =
            anchor.serverAtAnchor + Math.max(0, monotonicAt - anchor.monotonicAt);
          anchor = {
            monotonicAt,
            serverAtAnchor: Math.max(previousEffective, deliveredServerNow),
          };
        }
        delivered = deliveredServerNow;
      }
      const elapsedServerNow = anchor
        ? anchor.serverAtAnchor + Math.max(0, monotonicAt - anchor.monotonicAt)
        : null;
      const effectiveServerNow =
        elapsedServerNow === null
          ? null
          : Math.max(state.effectiveServerNow ?? elapsedServerNow, elapsedServerNow);
      if (
        state.anchor === anchor &&
        state.deliveredServerNow === delivered &&
        state.effectiveServerNow === effectiveServerNow &&
        state.sourceTick === tick
      ) {
        return;
      }
      const changedEffective = state.effectiveServerNow !== effectiveServerNow;
      state = { anchor, deliveredServerNow: delivered, effectiveServerNow, sourceTick: tick };
      if (changedEffective) {
        notify();
      }
    },
  };
}

/**
 * Advances the server clock using monotonic elapsed time since a `serverNow`
 * sample was delivered. Delivery itself anchors a fresh sample; device wall
 * clock changes and time spent before the sample arrived never move the office
 * cutoff. Re-delivering the same `serverNow` keeps the existing anchor, and the
 * effective clock never moves backwards while active. Pausing the fetch resets
 * the anchor so a resumed subscription starts fresh.
 */
function useAnchoredServerNow(status: MyCheckInStatus | undefined, active: boolean, tick: number) {
  const [store] = useState(createServerClockStore);
  const deliveredServerNow = status?.serverNow;

  useLayoutEffect(() => {
    store.sync(active, deliveredServerNow, tick);
  }, [active, deliveredServerNow, store, tick]);

  const effectiveServerNow = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getServerSnapshot
  );

  if (!active) {
    return null;
  }
  return effectiveServerNow ?? status?.serverNow ?? null;
}

function useLateClockOutWindowOpen(
  session: MyCheckInStatus["openFromEarlierDay"],
  serverNow: number | null
) {
  const deadline = session ? session.clockInAt + LATE_CLOCK_OUT_MS : null;
  const [expiredDeadline, setExpiredDeadline] = useState<number | null>(null);
  useEffect(() => {
    if (deadline === null || serverNow === null) {
      return;
    }
    const remaining = deadline - serverNow;
    if (remaining < 0) {
      return;
    }
    const timer = globalThis.setTimeout(() => setExpiredDeadline(deadline), remaining + 1);
    return () => globalThis.clearTimeout(timer);
  }, [deadline, serverNow]);
  if (!session || deadline === null || serverNow === null) {
    return false;
  }
  return canClockOutLate(session, serverNow) && expiredDeadline !== deadline;
}

export interface OfficeCheckInViewProps {
  access: OfficeCheckInAccess | null | undefined;
  allowed: boolean;
  canFetch: boolean;
  has: (permission: string) => boolean;
}

function teamDayArgs(workDate: string, officeId: Id<"offices"> | null) {
  if (officeId) {
    return { officeId, workDate };
  }
  return { workDate };
}

type Section = "setup" | "today";

const SECTIONS: { label: string; value: Section }[] = [
  { label: "Today", value: "today" },
  { label: "Office setup", value: "setup" },
];

function useOfficeCheckInData(shouldFetch: boolean, wantsOverview: boolean) {
  const [mountBase] = useState(() => Date.now());
  const [mountMonotonic] = useState(() => monotonicNow());
  const tick = useActiveOperationReferenceNow(shouldFetch);
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (!shouldFetch) {
      return;
    }
    const syncStep = () => {
      const elapsed = Math.max(0, monotonicNow() - mountMonotonic);
      const nextStep = Math.floor(elapsed / REFERENCE_QUANTUM_MS);
      setStep((current) => (current === nextStep ? current : nextStep));
    };
    const interval = globalThis.setInterval(syncStep, OPERATION_REFERENCE_TICK_MS);
    return () => globalThis.clearInterval(interval);
  }, [mountMonotonic, shouldFetch]);
  const referenceNow = mountBase + step * REFERENCE_QUANTUM_MS;
  const status = useQuery(api.crm.officeCheckIns.myStatus, shouldFetch ? { referenceNow } : "skip");
  const [chosenDate, setChosenDate] = useState<string | null>(null);
  const [officeFilter, setOfficeFilter] = useState<Id<"offices"> | null>(null);
  const workDate = chosenDate ?? status?.workDate ?? null;
  const teamArgs =
    shouldFetch && status?.canOversee && workDate ? teamDayArgs(workDate, officeFilter) : "skip";
  const team = useQuery(api.crm.officeCheckIns.teamDay, teamArgs);
  // The admin overview is only read while Office setup is open.
  const overview = useQuery(
    api.crm.officeCheckInAdmin.overview,
    shouldFetch && wantsOverview ? {} : "skip"
  );
  const changeDate = (value: string) => setChosenDate(value || null);
  const changeOffice = (value: string) =>
    setOfficeFilter(team?.offices.find((office) => office.id === value)?.id ?? null);
  return {
    changeDate,
    changeOffice,
    officeFilter,
    overview,
    status,
    team,
    tick,
    workDate,
  };
}

function PageTitle() {
  return (
    <h2 className="portal-page-title -mb-2 font-heading font-semibold text-brand-dark">
      Office check-in
    </h2>
  );
}

type OfficeCheckInData = ReturnType<typeof useOfficeCheckInData>;

function canAdministerOffices(
  access: OfficeCheckInViewProps["access"],
  has: OfficeCheckInViewProps["has"]
) {
  return isExactAdmin(access ?? undefined) || has(P.MANAGE_STAFF);
}

/** Keeps an open dialog on the live row so a reactive update shows the current record. */
function liveDialogTarget(dialog: TeamRecordDialogTarget | null, team: OfficeCheckInData["team"]) {
  const liveRow = dialog && team?.rows.find((row) => row.staffId === dialog.row.staffId);
  return dialog && liveRow ? { ...dialog, row: liveRow } : dialog;
}

function OfficeTodaySection({
  data,
  earlierDayClockOutOpen,
  onOpen,
  status,
}: {
  data: OfficeCheckInData;
  earlierDayClockOutOpen: boolean;
  onOpen: (row: TeamDayRow) => void;
  status: NonNullable<OfficeCheckInData["status"]>;
}) {
  const { workDate } = data;
  return (
    <>
      <MyDayPanel earlierDayClockOutOpen={earlierDayClockOutOpen} status={status} />
      {status.canOversee && workDate ? (
        <TeamDayPanel
          officeId={data.officeFilter ?? ""}
          onOfficeChange={data.changeOffice}
          onOpen={onOpen}
          onWorkDateChange={data.changeDate}
          team={data.team}
          today={status.workDate}
          workDate={workDate}
        />
      ) : null}
    </>
  );
}

export function OfficeCheckInView({ access, allowed, canFetch, has }: OfficeCheckInViewProps) {
  const shouldFetch = allowed && canFetch;
  const canAdminister = canAdministerOffices(access, has);
  const [chosenSection, setSection] = useState<Section>("today");
  const section = canAdminister ? chosenSection : "today";
  const data = useOfficeCheckInData(shouldFetch, section === "setup");
  const [dialog, setDialog] = useState<TeamRecordDialogTarget | null>(null);
  const { status, team } = data;
  const effectiveServerNow = useAnchoredServerNow(status, shouldFetch, data.tick);
  const earlierDayClockOutOpen = useLateClockOutWindowOpen(
    status?.openFromEarlierDay ?? null,
    effectiveServerNow
  );

  if (!shouldFetch) {
    return null;
  }
  if (!status) {
    return (
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
        <PageTitle />
        <Panel title="My day">
          <p className="text-brand-muted text-sm" role="status">
            Loading your check-in…
          </p>
        </Panel>
      </div>
    );
  }

  const openDialog = (row: TeamDayRow) => {
    if (team) {
      setDialog({ row, workDate: team.workDate });
    }
  };
  const closeDialog = () => setDialog(null);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <PageTitle />
      {/* Today for everyone; Office setup only for people who can administer offices. */}
      {canAdminister ? (
        <PortalViewToggle
          label="Office check-in section"
          onChange={setSection}
          options={SECTIONS}
          value={section}
        />
      ) : null}
      <div className="space-y-6">
        {section === "setup" ? (
          <OfficeSetupPanel
            overview={data.overview}
            timeZone={status.timeZone || DEFAULT_OFFICE_TIME_ZONE}
          />
        ) : (
          <OfficeTodaySection
            data={data}
            earlierDayClockOutOpen={earlierDayClockOutOpen}
            onOpen={openDialog}
            status={status}
          />
        )}
      </div>
      <TeamRecordDialog
        deletion={status.deletion}
        onClose={closeDialog}
        target={liveDialogTarget(dialog, team)}
      />
    </div>
  );
}
