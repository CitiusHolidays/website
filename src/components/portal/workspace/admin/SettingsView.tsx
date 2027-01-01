"use client";

import { Trash2 } from "lucide-react";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { PortalTabs } from "@/components/portal/PortalTabs";
import { usePortalToast } from "@/components/portal/PortalToast";
import { usePortalFilterActions } from "@/components/portal/portalFilterActionsState";
import { QueryRowActions } from "@/components/portal/QueryRowActions";
import { SelectableDataTable } from "@/components/portal/SelectableDataTable";
import { SteadyLabel } from "@/components/portal/SteadyLabel";
import { GoogleDriveConnectionPanel } from "@/components/portal/settings/GoogleDriveConnectionPanel";
import { HealthPanel } from "@/components/portal/settings/HealthPanel";
import { OperationalControlsPanel } from "@/components/portal/settings/OperationalControlsPanel";
import { isExactAdmin } from "@/components/portal/settings/operationalControlViewModel";
import type { PortalGridColumn } from "@/lib/portal/portalDataGrid";
import { resolveTabId } from "@/lib/portal/portalTabs";
import { moreRowsFrom } from "@/lib/portal/portalTanStackTableEquivalence";
import { EmptyState, LoadingPanel } from "../portalAdminHelpers";
import { filterDropdowns, onboardingActionLabel } from "../portalAdminUtils";
import type { PortalStaffSettingsRow, SettingsViewProps } from "../portalViewTypes";
import { formatConvexError, strong } from "../portalWorkspaceListHelpers";
import { Badge, Panel } from "../portalWorkspaceListUi";
import { refusedInOneLine } from "./refusedInOneLine";
import { StaffOpenWorkGate } from "./StaffOpenWorkGate";

type StaffRow = PortalStaffSettingsRow;
type BadgeTone = "blue" | "gray" | "green" | "red";

interface StaffBadge {
  label: string;
  tone: BadgeTone;
}

interface StaffStatus extends StaffBadge {
  meaning: string;
}

const LazyStaffWorkbookImportPanel = dynamic(
  () =>
    import("@/components/portal/settings/StaffWorkbookImportPanel").then(
      (module) => module.StaffWorkbookImportPanel
    ),
  { loading: () => <LoadingPanel />, ssr: false }
);

const STAFF_TAB = "staff";
const LIVE_CONTROLS_TAB = "live-controls";
const INTEGRATIONS_TAB = "integrations";
const HEALTH_TAB = "health";

function settingsTabs(isAdmin: boolean, staffCount: number | undefined) {
  const tabs = [
    { count: staffCount, id: STAFF_TAB, label: "Staff" },
    { id: "dropdowns", label: "Dropdown values" },
    { id: "workbook", label: "Leave workbook" },
  ];
  return isAdmin
    ? [
        ...tabs,
        { id: LIVE_CONTROLS_TAB, label: "Live controls" },
        { id: INTEGRATIONS_TAB, label: "Integrations" },
        { id: HEALTH_TAB, label: "Health" },
      ]
    : tabs;
}

function onboardingBadge(row: StaffRow): StaffBadge {
  if (row.onboardingStatus === "ready") {
    return { label: "Ready", tone: "green" };
  }
  if (row.onboardingStatus === "pending") {
    return { label: "Pending", tone: "blue" };
  }
  return { label: "Not started", tone: "gray" };
}

/** One status per row: inactive staff cannot sign in, so their onboarding state is secondary. */
function staffStatus(row: StaffRow): StaffStatus {
  if (!row.active) {
    return { label: "Inactive", meaning: "Inactive: cannot sign in", tone: "red" };
  }
  const onboarding = onboardingBadge(row);
  return {
    label: `Active · ${onboarding.label}`,
    meaning: `Active, onboarding ${onboarding.label.toLowerCase()}`,
    tone: onboarding.tone,
  };
}

function StaffRowActions({
  deleteItem,
  openModal,
  removeStaff,
  row,
  startStaffOnboarding,
}: Pick<SettingsViewProps, "deleteItem" | "openModal" | "removeStaff" | "startStaffOnboarding"> & {
  row: StaffRow;
}) {
  const toast = usePortalToast();
  const [isSending, setIsSending] = useState(false);
  const edit = () => {
    openModal("staff", {
      confirmationDate: row.confirmationDate || "",
      department: row.department,
      emailAlertRoles: row.emailAlertRoles || [],
      employmentStatus: row.employmentStatus || "Confirmed",
      joiningDate: row.joiningDate || "",
      leaveHeadApproverId: row.leaveHeadApproverId || "",
      leavePolicyGroup: row.leavePolicyGroup || "",
      location: row.location,
      marriageLeaveUsed: Boolean(row.marriageLeaveUsed),
      maternityEventsUsed: String(row.maternityEventsUsed ?? 0),
      mobile: row.mobile,
      paternityEventsUsed: String(row.paternityEventsUsed ?? 0),
      reportingManagerName: row.reportingManagerName || "",
      reportingManagerStaffId: row.reportingManagerStaffId || "",
      staffActive: row.active,
      staffEmail: row.email,
      staffFunction: row.function,
      staffId: String(row.id),
      staffName: row.name,
      staffRoles: row.roles,
    });
  };
  const sendOnboarding = async () => {
    setIsSending(true);
    try {
      const result = await startStaffOnboarding({ staffId: String(row.id) });
      toast.success(result?.message || `Onboarding email sent to ${row.email}.`);
    } catch (err) {
      console.error(err);
      toast.error(formatConvexError(err, "Unable to send the onboarding email. Try again."));
    }
    setIsSending(false);
  };
  const remove = () => {
    const staffId = String(row.id);
    deleteItem(
      row.email,
      (args: { staffId: string }) => refusedInOneLine(removeStaff(args)),
      { staffId },
      {
        gate: (contents) => <StaffOpenWorkGate staffId={staffId}>{contents}</StaffOpenWorkGate>,
      }
    );
  };

  return (
    <QueryRowActions
      label={row.name}
      overflowActions={[
        <button disabled={isSending} key="onboarding" onClick={sendOnboarding} type="button">
          <SteadyLabel
            className="justify-items-start"
            label={onboardingActionLabel(row)}
            saving={isSending}
            savingLabel="Sending…"
          />
        </button>,
        <button
          aria-label={`Delete ${row.email}`}
          className="portal-danger-btn"
          key="delete"
          onClick={remove}
          type="button"
        >
          <Trash2 aria-hidden="true" size={13} />
          Delete
        </button>,
      ]}
      primaryAction={
        <button className="portal-small-btn" onClick={edit} type="button">
          Edit
        </button>
      }
    />
  );
}

type StaffActionProps = Pick<
  SettingsViewProps,
  "deleteItem" | "openModal" | "removeStaff" | "startStaffOnboarding"
>;

function staffActionColumn(actions: StaffActionProps): PortalGridColumn<StaffRow> {
  return {
    id: "action",
    kind: "action",
    label: "Action",
    render: (row) => <StaffRowActions {...actions} row={row} />,
  };
}

/** The everyday view: who someone is, what they can do and whether they can sign in. */
function compactStaffColumns(actions: StaffActionProps): PortalGridColumn<StaffRow>[] {
  return [
    {
      id: "name",
      kind: "identity",
      label: "Name",
      render: (row) => (
        <span className="flex min-w-0 flex-col">
          {strong(row.name)}
          <span className="break-all text-brand-muted text-xs">{row.email}</span>
        </span>
      ),
      sortValue: (row) => row.name,
    },
    {
      id: "roles",
      label: "Roles",
      render: (row) => row.roles.join(", "),
    },
    {
      id: "department",
      label: "Department",
      render: (row) => row.department || "-",
    },
    {
      id: "status",
      kind: "status",
      label: "Status",
      render: (row) => {
        const status = staffStatus(row);
        return <Badge label={status.label} meaning={status.meaning} tone={status.tone} />;
      },
    },
    staffActionColumn(actions),
  ];
}

/** Every stored field, for audits and reporting-line checks. */
function allStaffColumns(actions: StaffActionProps): PortalGridColumn<StaffRow>[] {
  return [
    {
      id: "name",
      kind: "identity",
      label: "Name",
      render: (row) => strong(row.name),
      sortValue: (row) => row.name,
    },
    {
      id: "email",
      label: "Email",
      render: (row) => row.email,
    },
    {
      id: "leave-head-approver",
      label: "Leave head approver",
      render: (row) => row.leaveHeadApproverName || "From leave matrix",
    },
    {
      id: "reporting-manager",
      label: "Reporting manager",
      render: (row) => row.reportingManagerName || "-",
    },
    {
      id: "department",
      label: "Department",
      render: (row) => row.department || "-",
    },
    {
      id: "function",
      label: "Function",
      render: (row) => row.function || "-",
    },
    {
      id: "location",
      label: "Location",
      render: (row) => row.location || "-",
    },
    {
      id: "roles",
      label: "Roles",
      render: (row) => row.roles.join(", "),
    },
    {
      id: "email-alerts",
      label: "Additional email alert roles",
      render: (row) =>
        row.emailAlertRoles && row.emailAlertRoles.length > 0
          ? row.emailAlertRoles.join(", ")
          : "No additional email alert roles",
    },
    {
      id: "onboarding",
      label: "Onboarding",
      render: (row) => {
        const badge = onboardingBadge(row);
        return <Badge label={badge.label} tone={badge.tone} />;
      },
    },
    {
      id: "active",
      kind: "status",
      label: "Active",
      render: (row) => (
        <Badge label={row.active ? "Active" : "Inactive"} tone={row.active ? "green" : "red"} />
      ),
    },
    staffActionColumn(actions),
  ];
}

function StaffTab({
  actions,
  searchTerm,
  staff,
}: {
  actions: StaffActionProps;
  searchTerm: string;
  staff: StaffRow[] | undefined;
}) {
  const [showAllColumns, setShowAllColumns] = useState(false);
  const { pagination } = usePortalFilterActions();
  const toggleColumns = () => setShowAllColumns((current) => !current);
  return (
    <Panel
      action={
        <button
          aria-controls="settings-staff-table"
          className="portal-small-btn min-h-11 shrink-0 md:min-h-9"
          onClick={toggleColumns}
          type="button"
        >
          {showAllColumns ? "Show fewer columns" : "Show all columns"}
        </button>
      }
      subtitle="Who can sign in to Citius Connect, their roles and onboarding."
      title="Staff access"
    >
      <div id="settings-staff-table">
        {/* The staff come 50 at a time. Only this tab lists them, so the table loads the rest. */}
        <SelectableDataTable
          {...moreRowsFrom(pagination)}
          columns={showAllColumns ? allStaffColumns(actions) : compactStaffColumns(actions)}
          compact
          empty="No staff records yet."
          filtersActive={Boolean(searchTerm)}
          rowLabel={(row: StaffRow) => row.name}
          rows={staff}
        />
      </div>
    </Panel>
  );
}

function DropdownValuesTab({
  dropdowns,
  searchTerm,
}: {
  dropdowns: Record<string, string[]>;
  searchTerm: string;
}) {
  const visibleDropdowns = filterDropdowns(dropdowns, searchTerm);
  return (
    <Panel
      subtitle="The choices staff see in workflow forms. They can't be changed here."
      title="Workflow dropdown values (read-only)"
    >
      {searchTerm && Object.keys(visibleDropdowns).length === 0 ? (
        <EmptyState label="No workflow dropdown values match your search." />
      ) : (
        <dl>
          {Object.entries(visibleDropdowns).map(([category, values]) => (
            <div
              className="grid gap-x-6 gap-y-2 border-brand-border border-t py-3 first:border-t-0 md:grid-cols-[12rem_minmax(0,1fr)]"
              key={category}
            >
              <dt className="font-medium text-brand-dark text-sm capitalize">{category}</dt>
              <dd className="flex flex-wrap gap-2">
                {values.map((value) => (
                  <Badge key={value} label={value} tone="gray" />
                ))}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </Panel>
  );
}

function WorkbookTab() {
  const [open, setOpen] = useState(false);
  if (open) {
    return <LazyStaffWorkbookImportPanel onClose={() => setOpen(false)} />;
  }
  return (
    <Panel
      subtitle="Upload the leave matrix spreadsheet to preview new or changed staff records and approver routing before you apply them."
      title="Leave matrix workbook"
    >
      <button className="portal-outline-btn" onClick={() => setOpen(true)} type="button">
        Open workbook import
      </button>
    </Panel>
  );
}

export function SettingsView({
  access,
  staff,
  dropdowns,
  search,
  openModal,
  deleteItem,
  removeStaff,
  startStaffOnboarding,
}: SettingsViewProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const canUseLiveControls = isExactAdmin(access);
  // The workspace passes undefined while staff rows load, despite the prop type; the table
  // renders its loading state from that, so keep it and leave the tab count off until then.
  const loadedStaff: StaffRow[] | undefined = Array.isArray(staff) ? staff : undefined;
  // While there are more to load, their number is not known.
  const { moreToLoad = false } = usePortalFilterActions();
  const tabs = settingsTabs(canUseLiveControls, moreToLoad ? undefined : loadedStaff?.length);
  // An unknown tab, or one of the last three for anyone but an exact Admin, falls back to Staff.
  const tab = resolveTabId(
    tabs.map((item) => item.id),
    searchParams.get("tab"),
    STAFF_TAB
  );
  const setTab = (nextTab: string) => {
    // The address bar already holds a search committed by this same click; useSearchParams lags it.
    const params = new URLSearchParams(window.location.search);
    params.set("tab", nextTab);
    router.replace(`${window.location.pathname}?${params.toString()}`, { scroll: false });
  };
  const searchTerm = search.trim();
  const actions = { deleteItem, openModal, removeStaff, startStaffOnboarding };

  return (
    <PortalTabs ariaLabel="Settings sections" items={tabs} onValueChange={setTab} value={tab}>
      {tab === STAFF_TAB ? (
        <StaffTab actions={actions} searchTerm={searchTerm} staff={loadedStaff} />
      ) : null}
      {tab === "dropdowns" ? (
        <DropdownValuesTab dropdowns={dropdowns} searchTerm={searchTerm} />
      ) : null}
      {tab === "workbook" ? <WorkbookTab /> : null}
      {tab === LIVE_CONTROLS_TAB && canUseLiveControls ? <OperationalControlsPanel /> : null}
      {tab === INTEGRATIONS_TAB && canUseLiveControls ? <GoogleDriveConnectionPanel /> : null}
      {tab === HEALTH_TAB && canUseLiveControls ? <HealthPanel /> : null}
    </PortalTabs>
  );
}
