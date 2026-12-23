"use client";

import { useState } from "react";
import { PortalTabs } from "@/components/portal/PortalTabs";
import { usePortalToast } from "@/components/portal/PortalToast";
import { usePortalFilterActions } from "@/components/portal/portalFilterActionsState";
import { useRecordDrawer } from "@/components/portal/record/recordDrawerContext";
import { SelectableDataTable } from "@/components/portal/SelectableDataTable";
import {
  canCreateJobCardFromAccounts,
  canManageJobCardCreatorAccess,
} from "@/lib/portal/permissions";
import { moreRowsFrom } from "@/lib/portal/portalTanStackTableEquivalence";
import { runMutation } from "@/lib/portal/runMutation";
import type { AccountsJobCardViewProps, PortalQueryListRow } from "../portalViewTypes";
import { isQueryConfirmed } from "../portalWorkspaceListHelpers";
import { Badge } from "../portalWorkspaceListUi";
import { Missing } from "../queryList/QueryCells";
import { useActiveLocalReferenceDate } from "../usePortalReferenceClock";
import { jobCardQueueColumns, jobCardsByQuery } from "./jobCardQueueColumns";
import { PAYMENT_TERMS_REFERENCE_ROWS } from "./paymentTerms";

/** One table page, so the list keeps its size when the rows arrive. */
const LOADING_ROWS = 25;

type CreatorRow = NonNullable<AccountsJobCardViewProps["creators"]>[number];

function CreatorAccessButton({
  row,
  setJobCardCreatorAccess,
}: {
  row: CreatorRow;
  setJobCardCreatorAccess: AccountsJobCardViewProps["setJobCardCreatorAccess"];
}) {
  const toast = usePortalToast();
  const toggleAccess = () =>
    runMutation(
      {
        showToast: toast,
        successMessage: row.jobCardCreatorEnabled
          ? "Job Card creator access removed."
          : "Job Card creator access enabled.",
      },
      () => setJobCardCreatorAccess({ enabled: !row.jobCardCreatorEnabled, staffId: row.id })
    );
  const label = row.jobCardCreatorEnabled ? "Disable" : "Enable";
  return (
    <button
      aria-label={`${label} ${row.name}`}
      className="portal-small-btn portal-row-action"
      onClick={toggleAccess}
      type="button"
    >
      {label}
    </button>
  );
}

function JobCardCreators({
  access,
  creators,
  setJobCardCreatorAccess,
}: Pick<AccountsJobCardViewProps, "access" | "creators" | "setJobCardCreatorAccess">) {
  const canAssignCreator = canManageJobCardCreatorAccess(access);
  return (
    <SelectableDataTable
      canLoadMore={false}
      columns={[
        {
          cellClassName: "font-medium",
          id: "name",
          kind: "identity",
          label: "Name",
          render: (row) => row.name,
        },
        { id: "email", label: "Email", render: (row) => row.email },
        { id: "role", label: "Role", render: (row) => row.roles.join(", ") },
        {
          id: "create-access",
          label: "Create access",
          render: (row) => (
            <Badge
              label={row.jobCardCreatorEnabled ? "Enabled" : "View only"}
              tone={row.jobCardCreatorEnabled ? "green" : "slate"}
            />
          ),
        },
        {
          id: "action",
          kind: "action",
          label: "Action",
          render: (row) =>
            canAssignCreator ? (
              <CreatorAccessButton row={row} setJobCardCreatorAccess={setJobCardCreatorAccess} />
            ) : (
              <Missing>Managed by head</Missing>
            ),
        },
      ]}
      compact
      empty="No Accounts staff found."
      rowLabel={(row) => row.name}
      rows={creators}
    />
  );
}

function PaymentTermsReference() {
  return (
    <SelectableDataTable
      columns={[
        {
          cellClassName: "font-medium",
          id: "type",
          kind: "identity",
          label: "Type",
          render: (row) => row.type,
        },
        { id: "advance", label: "Advance", render: (row) => row.advance },
        { id: "balance", label: "Balance", render: (row) => row.balance },
        { id: "notification", label: "Notification", render: (row) => row.notify },
      ]}
      compact
      empty="No payment terms configured."
      rowLabel={(row) => row.type}
      rows={PAYMENT_TERMS_REFERENCE_ROWS}
    />
  );
}

/** Confirmed orders first; who may open Job Cards and the usual terms are a tab away. */
export function AccountsJobCardView({
  rows,
  filtersActive = false,
  jobCards,
  creators,
  setJobCardCreatorAccess,
  openModal,
  access,
  pagination,
}: AccountsJobCardViewProps) {
  const [tab, setTab] = useState("waiting");
  const { moreToLoad = false } = usePortalFilterActions();
  const { current, openRecord } = useRecordDrawer();
  const today = useActiveLocalReferenceDate(true);
  const confirmed = rows?.filter(isQueryConfirmed);

  return (
    <PortalTabs
      ariaLabel="Accounts and Job Cards"
      items={[
        {
          // A part-loaded list has no true total to show.
          count: moreToLoad ? undefined : confirmed?.length,
          id: "waiting",
          label: "Waiting for a Job Card",
        },
        { id: "creators", label: "Job Card creators" },
        { id: "terms", label: "Payment terms reference" },
      ]}
      onValueChange={setTab}
      value={tab}
    >
      {tab === "waiting" ? (
        <SelectableDataTable<PortalQueryListRow>
          {...moreRowsFrom(pagination)}
          columns={jobCardQueueColumns({
            canCreateJobCards: canCreateJobCardFromAccounts(access, creators),
            jobByQuery: jobCardsByQuery(jobCards),
            openModal,
            today,
          })}
          columnsId="accounts-job-cards"
          compact
          empty="No confirmed orders waiting for Job Card creation."
          filtersActive={filtersActive}
          loadingRows={LOADING_ROWS}
          onOpenRow={(row, options) => openRecord({ id: String(row.id), kind: "query" }, options)}
          openRowId={current?.kind === "query" ? current.id : null}
          rows={confirmed}
        />
      ) : null}
      {tab === "creators" ? (
        <JobCardCreators
          access={access}
          creators={creators}
          setJobCardCreatorAccess={setJobCardCreatorAccess}
        />
      ) : null}
      {tab === "terms" ? <PaymentTermsReference /> : null}
    </PortalTabs>
  );
}
