import { formatDate } from "@/components/portal/PortalModalForm";
import type { PortalGridColumn } from "@/lib/portal/portalDataGrid";
import { timeInStage } from "@/lib/portal/queryListPresentation";
import type {
  AccountsJobCardViewProps,
  PortalJobCardListRow,
  PortalQueryListRow,
} from "../portalViewTypes";
import { Badge } from "../portalWorkspaceListUi";
import { Missing } from "../queryList/QueryCells";
import { paymentTermLabel } from "./paymentTerms";

type LinkedJobCard = Pick<PortalJobCardListRow, "createdAt" | "id" | "jobCode">;

/** The loaded Job Cards by the order they were opened for. */
export function jobCardsByQuery(jobCards: readonly PortalJobCardListRow[] | undefined) {
  return (jobCards ?? []).reduce((map, job) => {
    if (job.queryId) {
      map.set(String(job.queryId), job);
    }
    return map;
  }, new Map<string, LinkedJobCard>());
}

/** A deep-linked order can be shown here although it already has a Job Card. */
function linkedJobCard(
  row: PortalQueryListRow,
  jobByQuery: ReadonlyMap<string, LinkedJobCard>
): LinkedJobCard | undefined {
  const loaded = jobByQuery.get(String(row.id));
  if (loaded || !row.jobCardId) {
    return loaded;
  }
  return { id: row.jobCardId, jobCode: row.jobCardCode ?? "" };
}

function ConfirmedCell({ row, today }: { row: PortalQueryListRow; today: string }) {
  const waiting = timeInStage(row.confirmedAt, today);
  return (
    <span className="whitespace-nowrap tabular-nums">
      {formatDate(row.confirmedAt)}
      {waiting ? (
        <span className="ml-2 text-[length:var(--portal-meta-size)] text-brand-muted">
          {waiting}
          <span className="sr-only"> since it was confirmed</span>
        </span>
      ) : null}
    </span>
  );
}

function JobCardCell({ linkedJob }: { linkedJob: LinkedJobCard | undefined }) {
  if (!linkedJob) {
    return <Missing>Not opened</Missing>;
  }
  return (
    <span className="block whitespace-nowrap text-[length:var(--portal-meta-size)] text-brand-muted leading-5">
      <span className="block">
        Linked to <Badge label={linkedJob.jobCode} tone="green" />
      </span>
      {linkedJob.createdAt ? <span>Opened {formatDate(linkedJob.createdAt)}</span> : null}
    </span>
  );
}

function QueueAction({
  canCreateJobCards,
  linkedJob,
  openModal,
  row,
}: {
  canCreateJobCards: boolean;
  linkedJob: LinkedJobCard | undefined;
  openModal: AccountsJobCardViewProps["openModal"];
  row: PortalQueryListRow;
}) {
  if (linkedJob) {
    const openFiles = () =>
      openModal("commercialFiles", { entityId: String(linkedJob.id), entryPoint: "jobCard" });
    return (
      <button className="portal-small-btn portal-row-action" onClick={openFiles} type="button">
        Files
      </button>
    );
  }
  if (!canCreateJobCards) {
    return <Missing>View only</Missing>;
  }
  const openJobCard = () =>
    openModal("jobCard", {
      clientName: row.clientName,
      confirmedPax: String(row.paxCount),
      destination: row.destination,
      queryId: String(row.id),
      travelEndDate: row.travelEndDate,
      travelStartDate: row.travelStartDate,
    });
  return (
    <button className="portal-small-btn portal-row-action" onClick={openJobCard} type="button">
      Open JC
    </button>
  );
}

/** Confirmed orders that wait for their Job Card, one fact to a column. */
export function jobCardQueueColumns({
  canCreateJobCards,
  jobByQuery,
  openModal,
  today,
}: {
  canCreateJobCards: boolean;
  jobByQuery: ReadonlyMap<string, LinkedJobCard>;
  openModal: AccountsJobCardViewProps["openModal"];
  /** The viewer's date, YYYY-MM-DD. */
  today: string;
}): PortalGridColumn<PortalQueryListRow>[] {
  return [
    {
      cellClassName: "font-medium tabular-nums",
      id: "query",
      kind: "identity",
      label: "Query",
      render: (row) => <span className="text-citius-blue">{row.queryCode}</span>,
      sortValue: (row) => row.queryCode,
      width: 108,
    },
    {
      cellClassName: "font-medium",
      id: "client",
      label: "Client",
      maxWidth: 252,
      // The client leads a phone card; the code is its first fact.
      mobile: "primary",
      priority: -1,
      render: (row) => row.clientName,
      sortValue: (row) => row.clientName,
    },
    {
      hideable: true,
      id: "confirmed",
      label: "Confirmed",
      render: (row) => (row.confirmedAt ? <ConfirmedCell row={row} today={today} /> : null),
      sortValue: (row) => row.confirmedAt,
    },
    {
      hideable: true,
      id: "destination",
      label: "Destination",
      render: (row) => row.destination || <Missing>TBD</Missing>,
      sortValue: (row) => row.destination,
      width: 128,
    },
    {
      align: "right",
      hideable: true,
      id: "pax",
      label: "Pax",
      render: (row) => row.paxCount,
      sortValue: (row) => row.paxCount,
    },
    {
      hideable: true,
      id: "payment-terms",
      label: "Payment Terms",
      render: (row) => paymentTermLabel(row.queryType),
      sortValue: (row) => paymentTermLabel(row.queryType),
    },
    {
      id: "job-card",
      label: "Job Card",
      render: (row) => <JobCardCell linkedJob={linkedJobCard(row, jobByQuery)} />,
    },
    {
      id: "action",
      kind: "action",
      label: "Action",
      render: (row) => (
        <QueueAction
          canCreateJobCards={canCreateJobCards}
          linkedJob={linkedJobCard(row, jobByQuery)}
          openModal={openModal}
          row={row}
        />
      ),
    },
  ];
}
