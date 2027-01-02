"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { PortalTabs } from "@/components/portal/PortalTabs";
import { useRecordDrawer } from "@/components/portal/record/recordDrawerContext";
import { SelectableDataTable } from "@/components/portal/SelectableDataTable";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { markPortalNavigationFirstContent } from "@/lib/portal/navigationPerformance";
import { resolveTabId } from "@/lib/portal/portalTabs";
import { moreRowsFrom } from "@/lib/portal/portalTanStackTableEquivalence";
import type {
  FinanceViewProps,
  PortalFinanceOutstandingRow,
  PortalFinanceOverview,
  PortalFinancePnlRow,
  PortalInvoiceListRow,
} from "../portalViewTypes";
import { Panel } from "../portalWorkspaceListUi";
import { FinanceTotals } from "./finance/FinanceTotals";
import {
  invoiceAttention,
  invoiceColumns,
  OUTSTANDING_COLUMNS,
  outstandingAttention,
  PNL_COLUMNS,
} from "./finance/financeColumns";

/** One table page, so the list keeps its size when the rows arrive. */
const LOADING_ROWS = 25;

const TABS = [
  { id: "outstanding", label: "Outstanding payments" },
  { id: "invoices", label: "Invoices" },
  { id: "pnl", label: "Tour-wise P&L" },
];
const TAB_IDS = TABS.map((item) => item.id);

/**
 * What is owed comes first. The search and all filters but the dates reach only the invoices, so using
 * one shows them; clearing it goes back to the table that was open before. An address can name the tab.
 */
function useFinanceTab(invoicesFiltered: boolean) {
  const named = useSearchParams()?.get("tab") ?? null;
  const [tabs, setTabs] = useState({
    filtered: "invoices",
    plain: resolveTabId(TAB_IDS, named, "outstanding"),
  });
  const key = invoicesFiltered ? "filtered" : "plain";
  const setTab = (tab: string) => setTabs((current) => ({ ...current, [key]: tab }));
  return [tabs[key], setTab] as const;
}

function InvoicesTable({
  deleteItem,
  filtersActive,
  has,
  invoicePagination,
  openModal,
  removeInvoice,
  rows,
}: Omit<FinanceViewProps, "detailsFiltered" | "invoicesFiltered" | "loading" | "overview">) {
  const { current, openRecord } = useRecordDrawer();
  return (
    <SelectableDataTable<PortalInvoiceListRow>
      {...moreRowsFrom(invoicePagination)}
      columns={invoiceColumns(
        has(P.MANAGE_FINANCE) ? { deleteItem, openModal, removeInvoice } : undefined
      )}
      columnsId="finance-invoices"
      compact
      empty="No invoices yet."
      filtersActive={filtersActive}
      loadingRows={LOADING_ROWS}
      onOpenRow={(row, options) => openRecord({ id: String(row.id), kind: "invoice" }, options)}
      openRowId={current?.kind === "invoice" ? current.id : null}
      rowAttention={invoiceAttention}
      rowLabel={(row) => row.invoiceNumber}
      rows={rows}
    />
  );
}

function OutstandingTable({
  filtersActive,
  overview,
}: {
  filtersActive: boolean;
  overview: PortalFinanceOverview | undefined;
}) {
  const { current, openRecord } = useRecordDrawer();
  return (
    <SelectableDataTable<PortalFinanceOutstandingRow>
      {...moreRowsFrom(overview?.outstandingPagination)}
      columns={OUTSTANDING_COLUMNS}
      compact
      empty="No outstanding balances."
      filtersActive={filtersActive}
      loadingRows={LOADING_ROWS}
      onOpenRow={(row, options) => openRecord({ id: String(row.id), kind: "invoice" }, options)}
      openRowId={current?.kind === "invoice" ? current.id : null}
      rowAttention={outstandingAttention}
      rowLabel={(row) => `${row.clientName ?? ""} ${row.jobCode ?? ""}`.trim()}
      rows={overview?.outstanding}
    />
  );
}

function PnlTable({
  filtersActive,
  opensJobCards,
  overview,
}: {
  filtersActive: boolean;
  opensJobCards: boolean;
  overview: PortalFinanceOverview | undefined;
}) {
  return (
    <SelectableDataTable<PortalFinancePnlRow>
      {...moreRowsFrom(overview?.pnlPagination)}
      columns={PNL_COLUMNS}
      compact
      empty="No Job Cards available."
      filtersActive={filtersActive}
      loadingRows={LOADING_ROWS}
      rowHref={
        opensJobCards
          ? (row) => `/portal/job-cards/${encodeURIComponent(String(row.id))}`
          : undefined
      }
      rowLabel={(row) => `${row.clientName ?? ""} ${row.jobCode ?? ""}`.trim()}
      rows={overview?.pnl}
    />
  );
}

export function FinanceView({
  detailsFiltered = false,
  invoicesFiltered = false,
  loading = false,
  overview,
  ...invoices
}: FinanceViewProps) {
  const { rows } = invoices;
  useEffect(() => {
    if (!loading) {
      markPortalNavigationFirstContent("finance", rows?.length || overview ? "row" : "empty");
    }
  }, [loading, overview, rows]);
  const [tab, setTab] = useFinanceTab(invoicesFiltered);

  // The dates are read again for all but the invoices, so only these wait.
  const waiting = overview?.updating
    ? ({ "aria-busy": true, className: "portal-waiting" } as const)
    : undefined;

  const totalsReady = overview?.aggregateCoverage?.complete ?? true;
  if (overview && !totalsReady) {
    return (
      <div className="space-y-5">
        <Panel title="Finance totals are still updating">
          <p className="text-brand-muted text-sm">
            The totals, Outstanding payments and Tour-wise P&amp;L show here automatically once
            every invoice and expense is counted. Until then you can work with the invoices below.
          </p>
        </Panel>
        <InvoicesTable {...invoices} />
      </div>
    );
  }
  if (!(overview || loading)) {
    return <InvoicesTable {...invoices} />;
  }
  return (
    <PortalTabs ariaLabel="Finance records" items={TABS} onValueChange={setTab} value={tab}>
      <div className="mb-4">
        <div {...waiting}>
          <FinanceTotals {...overview} />
        </div>
      </div>
      {invoicesFiltered && tab !== "invoices" ? (
        <p className="mb-3 text-[length:var(--portal-meta-size)] text-brand-muted">
          Only the dates apply here. The search and other filters apply to Invoices.
        </p>
      ) : null}
      {tab === "invoices" ? (
        <InvoicesTable {...invoices} />
      ) : (
        <div {...waiting}>
          {tab === "outstanding" ? (
            <OutstandingTable filtersActive={detailsFiltered} overview={overview} />
          ) : (
            <PnlTable
              filtersActive={detailsFiltered}
              opensJobCards={invoices.has(P.VIEW_JOB_CARDS)}
              overview={overview}
            />
          )}
        </div>
      )}
    </PortalTabs>
  );
}
