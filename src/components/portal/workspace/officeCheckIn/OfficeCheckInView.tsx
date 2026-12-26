"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { DEFAULT_OFFICE_TIME_ZONE } from "@convex/crm/officeCheckInVerification";
import { useState } from "react";
import { PortalViewToggle } from "@/components/portal/PortalViewToggle";
import { isExactAdmin } from "@/components/portal/settings/operationalControlViewModel";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { useTrackedQuery as useQuery } from "@/lib/portal/trackedConvexSubscriptions";
import { Panel } from "../portalWorkspaceListUi";
import { useActiveOperationReferenceNow } from "../usePortalReferenceClock";
import { MyDayPanel } from "./MyDayPanel";
import { OfficeSetupPanel } from "./OfficeSetupPanel";
import type { OfficeCheckInAccess, TeamDayRow } from "./officeCheckInTypes";
import { TeamDayPanel } from "./TeamDayPanel";
import { TeamRecordDialog, type TeamRecordDialogTarget } from "./TeamRecordDialogs";

/**
 * The status query takes a reference time so its "today" follows the office
 * day. Rounding it keeps the subscription arguments stable between ticks
 * instead of opening a new subscription every 30 seconds.
 */
const REFERENCE_QUANTUM_MS = 5 * 60 * 1000;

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
  const tick = useActiveOperationReferenceNow(shouldFetch);
  const referenceNow = Math.floor(tick / REFERENCE_QUANTUM_MS) * REFERENCE_QUANTUM_MS;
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
    referenceNow,
    status,
    team,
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
  onOpen,
  status,
}: {
  data: OfficeCheckInData;
  onOpen: (row: TeamDayRow) => void;
  status: NonNullable<OfficeCheckInData["status"]>;
}) {
  const { workDate } = data;
  return (
    <>
      <MyDayPanel referenceNow={data.referenceNow} status={status} />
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
          <OfficeTodaySection data={data} onOpen={openDialog} status={status} />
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
