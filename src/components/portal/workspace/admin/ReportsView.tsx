"use client";

import { formatMoney as money } from "@convex/lib/money";
import type { ReactNode } from "react";
import { DashboardCoverageNotice } from "@/components/portal/dashboard/DashboardCoverageNotice";
import { PortalFigureStrip } from "@/components/portal/PortalFigureStrip";
import { SelectableDataTable } from "@/components/portal/SelectableDataTable";
import { useDueSoonPageShown } from "@/components/portal/shell/useDueSoonPageShown";
import type { PortalGridColumn } from "@/lib/portal/portalDataGrid";
import { usePortalLoadingAnnouncement } from "../portalAdminHelpers";
import type {
  PortalReportData,
  PortalReportLocationRow,
  ReportsViewProps,
} from "../portalViewTypes";
import { Panel } from "../portalWorkspaceListUi";

function amount(value: number | undefined) {
  return Number(value ?? 0).toLocaleString("en-IN");
}

type RevenueRow = PortalReportData["revenueByType"][number] & { id: string };

/** Close to what the two lists usually hold, so the page keeps its shape when they arrive. */
const LOADING_TYPE_ROWS = 8;
const LOADING_LOCATION_ROWS = 4;

/**
 * The amount as a length against the largest type. The figure itself says it. The track has one width in
 * every row, whatever the length of the amount beside it, so the bars share a scale.
 */
function BudgetBar({ share }: { share: number }) {
  return (
    <span
      aria-hidden
      className="hidden h-2 w-48 shrink-0 overflow-hidden rounded-full bg-brand-light md:block xl:w-64"
    >
      <span
        className="block h-full rounded-full bg-citius-blue"
        data-slot="budget-bar"
        style={{ width: `${share * 100}%` }}
      />
    </span>
  );
}

function revenueColumns(largest: number, confirmedOnly = false): PortalGridColumn<RevenueRow>[] {
  return [
    {
      cellClassName: "font-medium",
      id: "type",
      kind: "identity",
      label: "Type",
      render: (row) => row.queryType,
      sortValue: (row) => row.queryType,
    },
    {
      align: "right",
      cellClassName: "md:w-3/5",
      id: "pipeline-budget",
      label: confirmedOnly ? "Confirmed Budget" : "Pipeline Budget",
      render: (row) => (
        <span className="flex items-center gap-4">
          <BudgetBar share={largest > 0 ? Math.max(row.revenue ?? 0, 0) / largest : 0} />
          <span className="md:ml-auto">{money(row.revenue)}</span>
        </span>
      ),
      sortValue: (row) => row.revenue,
    },
    {
      align: "right",
      id: "queries",
      label: confirmedOnly ? "Confirmed Queries" : "Queries",
      render: (row) => row.count,
      sortValue: (row) => row.count,
    },
  ];
}

const LOCATION_COLUMNS: PortalGridColumn<PortalReportLocationRow>[] = [
  {
    cellClassName: "font-medium",
    id: "location",
    kind: "identity",
    label: "Location",
    render: (row) => row.location,
    sortValue: (row) => row.location,
  },
  {
    align: "right",
    id: "headcount",
    label: "Headcount",
    render: (row) => row.count,
    sortValue: (row) => row.count,
  },
];

/** Says that the stored totals are not ready, and what the amounts count until they are. */
function TotalsNotice({ aggregateCoverage, cut }: PortalReportData) {
  return aggregateCoverage?.complete === false ? (
    <div className="space-y-1">
      <DashboardCoverageNotice coverage={aggregateCoverage} />
      {cut?.totals ? (
        <p className="text-[length:var(--portal-meta-size)] text-brand-muted">
          {`Until then, the amounts count only the newest ${aggregateCoverage.detailRowLimit} queries and the newest ${aggregateCoverage.detailRowLimit} invoices, so they are too low.`}
        </p>
      ) : null}
    </div>
  ) : null;
}

/** What the headcount leaves out, in one line. */
function headcountNote({ aggregateCoverage, cut }: PortalReportData, dated: boolean) {
  return [
    dated ? "Current staff. The dates do not change this." : "",
    cut?.headcount ? `Only the first ${aggregateCoverage?.detailRowLimit} staff records.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** Accounts and Finance count confirmed queries alone, so no number of lost ones is shown to them. */
function outcomeFigure(summary: PortalReportData["summary"] | undefined) {
  return summary?.confirmedOnly
    ? { label: "Confirmed queries", value: `${summary.confirmedQueries}` }
    : {
        label: "Confirmed / lost",
        value: summary ? `${summary.confirmedQueries}/${summary.lostQueries}` : null,
      };
}

function ReportsLayout({
  headcount,
  headcountSubtitle = "",
  notice,
  revenue,
  summary,
}: {
  headcount: ReactNode;
  headcountSubtitle?: string;
  notice?: ReactNode;
  revenue: ReactNode;
  summary?: PortalReportData["summary"];
}) {
  const budgetLabel = summary?.confirmedOnly ? "Confirmed budget" : "Pipeline budget";
  return (
    <div className="space-y-6">
      {notice}
      <PortalFigureStrip
        figures={[
          {
            currency: "INR",
            label: budgetLabel,
            value: summary ? amount(summary.totalPipelineBudget) : null,
          },
          {
            currency: "INR",
            // The expected amount of every invoice, paid or not. Finance and Home name it the same.
            label: "Total revenue",
            value: summary ? amount(summary.confirmedRevenue) : null,
          },
          outcomeFigure(summary),
        ]}
        label="Report totals"
        stacked
      />
      <div className="grid gap-x-8 gap-y-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <Panel className="min-w-0" title={`${budgetLabel} by query type`}>
          {revenue}
        </Panel>
        <Panel className="min-w-0" subtitle={headcountSubtitle} title="Location-wise headcount">
          {headcount}
        </Panel>
      </div>
    </div>
  );
}

function ReportsLoading() {
  usePortalLoadingAnnouncement();
  return (
    <div aria-busy="true">
      <ReportsLayout
        headcount={
          <SelectableDataTable
            columns={LOCATION_COLUMNS}
            empty=""
            loadingRows={LOADING_LOCATION_ROWS}
            rows={undefined}
          />
        }
        revenue={
          <SelectableDataTable
            columns={revenueColumns(0)}
            empty=""
            loadingRows={LOADING_TYPE_ROWS}
            rows={undefined}
          />
        }
      />
    </div>
  );
}

export function ReportsView({ report, revenueFiltered = false }: ReportsViewProps) {
  useDueSoonPageShown("/portal/reports", Boolean(report));
  if (!report) {
    return <ReportsLoading />;
  }
  const { locationHeadcount, revenueByType, summary } = report;
  const largest = Math.max(0, ...revenueByType.map((row) => row.revenue ?? 0));
  return (
    <ReportsLayout
      headcount={
        <SelectableDataTable
          columns={LOCATION_COLUMNS}
          compact
          empty="No staff locations yet."
          rows={locationHeadcount}
        />
      }
      headcountSubtitle={headcountNote(report, revenueFiltered)}
      notice={<TotalsNotice {...report} />}
      revenue={
        <SelectableDataTable
          columns={revenueColumns(largest, summary.confirmedOnly)}
          compact
          empty={summary.confirmedOnly ? "No confirmed query yet." : "No query revenue yet."}
          filtersActive={revenueFiltered}
          rows={revenueByType.map((row) => ({ ...row, id: row.queryType }))}
        />
      }
      summary={summary}
    />
  );
}
