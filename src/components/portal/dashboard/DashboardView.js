"use client";

import { useRef, useState } from "react";
import { useDueSoonPageShown } from "@/components/portal/shell/useDueSoonPageShown";
import { useActiveLocalReferenceDate } from "@/components/portal/workspace/usePortalReferenceClock";
import { resolveDashboardPersona, resolveHomeRows } from "@/lib/portal/dashboardPersona";
import { normalizeDateRange } from "@/lib/portal/periodFilter";
import { DashboardCoverageNotice } from "./DashboardCoverageNotice";
import { HomeCounts } from "./HomeCounts";
import { HomeDecisions } from "./HomeDecisions";
import { HomeDepartures } from "./HomeDepartures";
import { HomeHeader } from "./HomeHeader";
import { HomeAway, HomeLeave } from "./HomeLeave";
import { HomeAttention, HomeChanges, HomeQueues, HomeWorkload } from "./HomeLists";
import { HomeNeeds } from "./HomeNeeds";
import { HomeOverdue } from "./HomeOverdue";
import { HomePayments } from "./HomePayments";
import { HomeReadiness, HomeTeam } from "./HomeReadiness";
import { HomeBlockFailed, HomeBlockSkeleton } from "./HomeSection";
import { HomeSplit } from "./HomeSplit";
import { HomeTrend } from "./HomeTrend";
import {
  buildAttentionItems,
  buildHomeMetrics,
  buildPipelineParts,
  buildPipelineTotal,
  buildQueueRows,
  buildReadinessRows,
  buildSplitTabs,
  buildTicketAttentionRows,
  buildTicketTotal,
  buildWorkflowRows,
  hasAllAttentionItems,
} from "./homeModel";
import { useHomeData } from "./useHomeData";
import { formatPeriodLabel, periodInHeading } from "./utils";

/**
 * The height each block holds while it loads, close to its usual size, and what is loading. Beside the
 * open sidebar on a small laptop the cards wrap and the totals take two rows: `narrowHeight`.
 */
const BLOCK_LOADING = {
  attention: { height: 0, label: "follow-ups", phoneHeight: 0 },
  away: { height: 154, label: "who is away", phoneHeight: 240 },
  changes: { height: 236, label: "recent changes", phoneHeight: 469 },
  costing: { height: 243, label: "queries to cost or send", phoneHeight: 470 },
  counts: { height: 155, label: "totals", narrowHeight: 264, phoneHeight: 365 },
  decisions: { height: 243, label: "decisions", phoneHeight: 528 },
  departures: { height: 227, label: "departures", narrowHeight: 307, phoneHeight: 598 },
  leave: { height: 266, label: "leave requests", phoneHeight: 466 },
  needs: { height: 243, label: "your queries", phoneHeight: 489 },
  overdue: { height: 266, label: "overdue balances", phoneHeight: 384 },
  payments: { height: 0, label: "payments to check", phoneHeight: 0 },
  pipeline: { height: 242, label: "pipeline", phoneHeight: 302 },
  queues: { height: 210, label: "follow-up queues", phoneHeight: 210 },
  readiness: { height: 384, label: "operations readiness", phoneHeight: 384 },
  split: { height: 294, label: "query totals", phoneHeight: 342 },
  team: { height: 320, label: "your team", phoneHeight: 420 },
  tickets: { height: 177, label: "ticket attention", phoneHeight: 177 },
  trend: { height: 281, label: "trend", phoneHeight: 281 },
  workflow: { height: 266, label: "department workflow", phoneHeight: 266 },
  workload: { height: 408, label: "team workload", phoneHeight: 428 },
};

/** Where a home's own totals, or its trend, are shorter or taller than the usual ones above. */
const LOADING_ON_HOME = {
  contracting: { counts: { narrowHeight: 155, phoneHeight: 259 } },
  finance: {
    counts: { narrowHeight: 155, phoneHeight: 228 },
    trend: { height: 304, phoneHeight: 375 },
  },
  operations: { counts: { narrowHeight: 238, phoneHeight: 232 } },
  sales: { counts: { narrowHeight: 155, phoneHeight: 259 } },
};

/** The read each block waits for, out of `home.reads`. */
const BLOCK_DATA = {
  attention: ({ summary }) => summary,
  away: ({ data }) => data.leave,
  changes: ({ data }) => data.changes,
  costing: ({ data }) => data.queries,
  counts: ({ summary }) => summary,
  decisions: ({ data }) => data.decisions,
  departures: ({ data }) => data.departures,
  leave: ({ data }) => data.leave,
  needs: ({ data }) => data.queries,
  overdue: ({ data }) => data.overdue,
  payments: ({ data }) => data.payments,
  pipeline: ({ summary }) => summary,
  queues: ({ summary }) => summary,
  readiness: ({ summary }) => summary,
  split: ({ blocks, data, summary }) => (blocks.has("needs") ? data.queries : summary),
  team: ({ data }) => data.workload,
  tickets: ({ summary }) => summary,
  trend: ({ data }) => data.trend,
  workflow: ({ summary }) => summary,
  workload: ({ data }) => data.workload,
};

const listText = new Intl.ListFormat("en-IN", { type: "conjunction" });

/**
 * Nothing while every total is whole and follows the period: the period control already names it.
 * Otherwise the period, unless the `heading` says it, and by name the totals that count outside it or may
 * miss older records.
 */
function totalsNote(summary, dateRange, totals, heading) {
  const { from, to } = normalizeDateRange(dateRange);
  const period = heading ? "" : `Period: ${formatPeriodLabel(dateRange)}. `;
  const always = from || to ? totals.filter((total) => total.everyPeriod) : [];
  const outside =
    always.length > 0
      ? `${listText.format(always.map((total) => total.label))} does not depend on the period`
      : "";
  const short = totals.filter((total) => total.partial).map((total) => total.label);
  if (short.length > 0) {
    return `${period}${outside && `${outside}. `}${listText.format(short)} ${short.length === 1 ? "counts" : "count"} only the newest ${summary.totalsFromNewest} records, so older work is missing.`;
  }
  return outside && period + outside;
}

/** The blocks whose list a total can be taken from. A departures list that failed has no count. */
const countableBlocks = ({ blocks, data }) =>
  data.departures.retry ? new Set([...blocks].filter((id) => id !== "departures")) : blocks;

/** Whether a total here may miss older records, or does not follow the chosen period. */
function hasLimitedTotals(summary, dateRange, reads) {
  const { from, to } = normalizeDateRange(dateRange);
  const counted = countableBlocks(reads);
  const outsidePeriod = (from || to) && counted.has("counts") && counted.has("departures");
  return Boolean(summary?.partialTotals?.length || outsidePeriod);
}

const ownQueriesNote = ({ complete }) =>
  complete ? "" : "Some are left out, so the counts are low.";

const BLOCK_VIEWS = {
  attention: ({ blocks, has, summary, today }) => (
    <HomeAttention
      complete={hasAllAttentionItems(summary)}
      items={buildAttentionItems({ blocks, has, summary })}
      today={today}
    />
  ),
  away: ({ data, today }) => <HomeAway data={data.leave.away} today={today} />,
  changes: ({ access, data }) => <HomeChanges access={access} rows={data.changes} />,
  costing: (home) => <HomeNeeds {...home.actions} data={home.data.queries} lane="contracting" />,
  counts: ({ data, dateRange, has, personaId, reads, summary }) => {
    const metrics = buildHomeMetrics({
      blocks: countableBlocks(reads),
      dateRange,
      departures: data.departures,
      has,
      personaId,
      summary,
    });
    const period = periodInHeading(dateRange);
    return (
      <HomeCounts
        metrics={metrics}
        note={totalsNote(summary, dateRange, metrics, period)}
        period={period}
      />
    );
  },
  decisions: (home) => <HomeDecisions {...home.actions} data={home.data.decisions} />,
  departures: ({ data, today }) => <HomeDepartures data={data.departures} today={today} />,
  leave: (home) => <HomeLeave {...home.actions} data={home.data.leave.pending} />,
  needs: (home) => <HomeNeeds {...home.actions} data={home.data.queries} lane="sales" />,
  overdue: ({ data, today }) => <HomeOverdue data={data.overdue} today={today} />,
  payments: ({ data }) => <HomePayments data={data.payments} />,
  pipeline: ({ dateRange, summary }) => (
    <HomeSplit
      link={{ href: "/portal/pipeline", label: "Open pipeline" }}
      note={totalsNote(summary, dateRange, [buildPipelineTotal(summary)])}
      tabs={[{ id: "stage", label: "Stage", parts: buildPipelineParts(summary, dateRange) }]}
      title="Pipeline by stage"
    />
  ),
  queues: ({ blocks, dateRange, has, summary }) => (
    <HomeQueues
      note={blocks.has("counts") ? "" : totalsNote(summary, dateRange, [buildTicketTotal(summary)])}
      rows={buildQueueRows({ blocks, dateRange, has, summary })}
    />
  ),
  readiness: ({ dateRange, has, summary }) => {
    const rows = buildReadinessRows({ dateRange, has, summary });
    return <HomeReadiness note={totalsNote(summary, dateRange, rows)} rows={rows} />;
  },
  split: ({ blocks, data, dateRange, summary }) => {
    const own = blocks.has("needs");
    return (
      <HomeSplit
        note={
          own
            ? ownQueriesNote(data.queries)
            : totalsNote(summary, dateRange, [buildPipelineTotal(summary)])
        }
        tabs={buildSplitTabs({
          breakdown: own ? data.queries.breakdown : null,
          dateRange,
          summary,
        })}
        title={own ? "Your open queries" : "Pipeline and queries"}
      />
    );
  },
  team: ({ data }) => <HomeTeam people={data.workload.myTeam} />,
  tickets: ({ dateRange, summary }) => (
    <HomeQueues
      empty="No ticket needs attention."
      note={totalsNote(summary, dateRange, [buildTicketTotal(summary)])}
      rows={buildTicketAttentionRows({ dateRange, summary })}
      title="Ticket attention"
    />
  ),
  trend: ({ data, today }) => (data.trend ? <HomeTrend data={data.trend} today={today} /> : null),
  workflow: ({ dateRange, has, summary }) => {
    const rows = buildWorkflowRows({ dateRange, has, summary });
    return (
      <HomeQueues
        empty="No department has open work."
        note={totalsNote(summary, dateRange, rows)}
        rows={rows}
        title="Department workflow"
      />
    );
  },
  workload: ({ data }) => (
    <HomeWorkload fromNewest={data.workload.fromNewest} rows={data.workload.capacity} />
  ),
};

function HomeBlockContent({ home, id, onRetry }) {
  const { data, retry } = BLOCK_DATA[id](home.reads);
  if (retry) {
    return (
      <HomeBlockFailed
        label={BLOCK_LOADING[id].label}
        onRetry={() => {
          onRetry();
          retry();
        }}
      />
    );
  }
  if (data === undefined) {
    const loading = { ...BLOCK_LOADING[id], ...LOADING_ON_HOME[home.personaId]?.[id] };
    return loading.height ? <HomeBlockSkeleton {...loading} /> : null;
  }
  return BLOCK_VIEWS[id](home);
}

/** The place of one block. It takes the focus from a pressed "Try again", which then goes away. */
function HomeBlock({ className = "", home, id }) {
  const placeRef = useRef(null);
  return (
    <div
      className={`min-w-0 outline-none [&:empty:not(:focus)]:hidden ${className}`}
      ref={placeRef}
      tabIndex={-1}
    >
      <HomeBlockContent
        home={home}
        id={id}
        onRetry={() => placeRef.current?.focus({ preventScroll: true })}
      />
    </div>
  );
}

/**
 * Two blocks stand side by side. A block with nothing to show gives its place away, and one that
 * has only its calm empty line takes a line of its own.
 */
function HomeRow({ home, ids }) {
  if (ids.length === 1) {
    return <HomeBlock home={home} id={ids[0]} />;
  }
  return (
    <div className="flex flex-col gap-8 empty:hidden xl:flex-row xl:flex-wrap">
      {ids.map((id) => (
        <HomeBlock
          className={`xl:has-[[data-home-empty]]:basis-full ${id === "trend" ? "xl:flex-[2]" : "xl:flex-1"}`}
          home={home}
          id={id}
          key={id}
        />
      ))}
    </div>
  );
}

/**
 * On these homes a queue that is often empty stands above the rest. Its place is tall while it loads
 * and one line when nothing waits, so what follows is drawn once it has answered and never moves.
 */
const ANSWERS_FIRST = { finance: new Set(["overdue", "payments", "decisions"]) };

/** The rows that can stand where they will stay. Once all could, they stay, also while one retries. */
function useSteadyRows(rows, personaId, isWaiting) {
  const [steadyHome, setSteadyHome] = useState(null);
  const waitsAt = rows.findIndex((ids) =>
    ids.some((id) => ANSWERS_FIRST[personaId]?.has(id) && isWaiting(id))
  );
  if (steadyHome !== personaId && waitsAt === -1) {
    setSteadyHome(personaId);
  }
  return steadyHome === personaId || waitsAt === -1 ? rows : rows.slice(0, waitsAt + 1);
}

const PERIOD_BLOCKS = [
  "counts",
  "queues",
  "pipeline",
  "readiness",
  "tickets",
  "workflow",
  "changes",
  "workload",
];

export function DashboardView({
  access,
  dateRange,
  decideApproval,
  decideLeave,
  formSavingRowId,
  has,
  openModal,
  setDateRange,
  signedIn = true,
  submitToContracting,
  summary,
}) {
  const today = useActiveLocalReferenceDate(true);
  const personaId = resolveDashboardPersona(has);
  const rows = resolveHomeRows(personaId, has);
  const blocks = new Set(rows.flat());
  const data = useHomeData({ blocks, dateRange, personaId, signedIn, today });
  const reads = { blocks, data, summary };
  // A block that says it could not be loaded is shown too.
  const isShown = (read) => read.data !== undefined || Boolean(read.retry);
  const steadyRows = useSteadyRows(rows, personaId, (id) => !isShown(BLOCK_DATA[id](reads)));
  useDueSoonPageShown(
    "/portal",
    [...blocks].every((id) => isShown(BLOCK_DATA[id](reads)))
  );

  const home = {
    access,
    actions: {
      decideApproval,
      decideLeave,
      formSavingRowId,
      has,
      openModal,
      submitToContracting,
      today,
    },
    blocks,
    data: Object.fromEntries(Object.entries(data).map(([name, read]) => [name, read.data])),
    dateRange,
    has,
    personaId,
    reads,
    summary: summary.data,
    today,
  };

  return (
    <div className="space-y-8" data-home={personaId}>
      <div className="space-y-4">
        <HomeHeader
          dateRange={dateRange}
          displayName={access?.name}
          generatedAt={summary.data?.generatedAt}
          has={has}
          limited={hasLimitedTotals(summary.data, dateRange, reads)}
          openModal={openModal}
          personaId={personaId}
          setDateRange={setDateRange}
          showPeriod={PERIOD_BLOCKS.some((id) => blocks.has(id))}
        />
        <DashboardCoverageNotice coverage={summary.data?.aggregateCoverage} />
      </div>
      {steadyRows.map((ids) => (
        <HomeRow home={home} ids={ids} key={ids.join("-")} />
      ))}
    </div>
  );
}
