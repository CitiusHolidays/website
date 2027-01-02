import { getViewFilterSearchKeys } from "@/lib/portal/listFilterConfig";
import { pipeViewRows } from "@/lib/portal/pipeViewRows";
import { usePortalCardLayout } from "@/lib/portal/portalCardLayout";
import type { PortalWorkspaceHeaderSlice } from "../workspace/PortalWorkspaceHeader";
import { useRowsDuringSearch, viewerScope } from "../workspace/useRowsDuringSearch";
import { boardStage } from "./boardStage";
import type { PipelineBoardData, PipelineFeed } from "./pipelineBoardContext";
import {
  boardStages,
  isOpenColumn,
  type PipelineMode,
  type PipelineRow,
  placeRows,
} from "./pipelineModel";
import { type QueryListArgs, useColumnPages } from "./useColumnPages";
import { usePipelineFolds } from "./usePipelineFolds";

/** Both boards open whole hold about 75 cards: five sales columns, or seven contracting ones. */
const PAGE_SIZE = { contracting: 10, sales: 15 } satisfies Record<PipelineMode, number>;
const STAGE_FIELD = { contracting: "contractingStatus", sales: "leadStage" } as const;

/** What the board needs of the page's header, which holds its filters. */
type BoardWorkspace = Pick<
  PortalWorkspaceHeaderSlice,
  | "access"
  | "allowed"
  | "dateRange"
  | "jobCardFilter"
  | "listFilterConfig"
  | "listFilters"
  | "pipelineFilters"
  | "pipelineMode"
  | "search"
  | "searchPreparing"
  | "setLeadStage"
  | "setListFilterValue"
>;

/** What the cards were asked for. Kept cards are read with the request that loaded them. */
interface CardsRequest extends Pick<BoardWorkspace, "dateRange" | "jobCardFilter" | "search"> {
  /** The filters beside the stage. */
  beside: Record<string, string>;
}

/** Whose board this is. Cards are never kept across a change here. */
function boardScope({ access, searchPreparing }: BoardWorkspace, mode: PipelineMode) {
  return searchPreparing ? null : JSON.stringify({ ...viewerScope(access), mode });
}

/** Changes with whatever decides which cards belong, so a move never outlives its board. */
function movesScope({ beside, dateRange, search }: CardsRequest, scope: string | null) {
  return JSON.stringify([
    scope,
    search.trim(),
    dateRange.from,
    dateRange.to,
    Object.entries(beside)
      .filter(([, value]) => value)
      .sort(([left], [right]) => left.localeCompare(right)),
  ]);
}

/** The list's filters with this column's stage in place of the one the stage bar has picked. */
function columnArgs(
  filters: QueryListArgs,
  beside: Record<string, string>,
  mode: PipelineMode,
  stage: string
) {
  // SAFETY: the page's own filter values and a stage of this board; the server refuses any other.
  return {
    ...filters,
    contractingStatus: beside.contractingStatus || undefined,
    leadStage: beside.leadStage || undefined,
    salesStatus: beside.salesStatus || undefined,
    [STAGE_FIELD[mode]]: stage,
  } as QueryListArgs;
}

interface ColumnRequest {
  /** Null while the column may not be asked for yet. */
  args: QueryListArgs | null;
  cards: CardsRequest;
  pageSize: number;
  /** Null when no cards may be shown from memory. */
  scope: string | null;
  shownRows: (rows: PipelineRow[], cards: CardsRequest) => PipelineRow[];
}

/** One place for a column. A place without a request asks for nothing. */
function useColumnFeed(request: ColumnRequest | undefined): PipelineFeed {
  const pages = useColumnPages(request?.args ?? null, request?.pageSize ?? 1);
  const kept = useRowsDuringSearch<PipelineRow, CardsRequest | undefined>({
    request: request?.cards,
    rows: request?.args ? pages.rows : undefined,
    scope: request?.scope ?? null,
  });
  return {
    awaiting: !kept.rows,
    canLoadMore: pages.canLoadMore,
    isLoadingMore: pages.isLoadingMore,
    loadMore: pages.loadMore,
    rows: request && kept.rows && kept.request ? request.shownRows(kept.rows, kept.request) : [],
    updating: kept.updating,
  };
}

/** The first pages of every open column, each read by its own stage. A folded column reads nothing. */
export function usePipelineFeeds(
  workspace: BoardWorkspace,
  /** Null while it is not known yet: a phone then waits, and shows no empty stage. */
  startStage: string | null
): PipelineBoardData {
  const { allowed, dateRange, jobCardFilter, listFilterConfig, pipelineFilters, search } =
    workspace;
  const mode = workspace.pipelineMode ?? "sales";
  const phone = usePortalCardLayout();
  const { boardFolded, isFolded } = usePipelineFolds();
  const { beside, picked, stages } = boardStage(workspace);
  const scope = boardScope(workspace, mode);
  const cards = { beside, dateRange, jobCardFilter, search };
  const shown =
    allowed && !boardFolded
      ? boardStages({
          isFolded,
          phone,
          pickedStage: picked,
          stages,
          startStage: startStage ?? "",
        })
      : [];
  const waits = phone && !picked && startStage === null;
  const open = new Set(shown.filter(({ state }) => isOpenColumn(state)).map(({ stage }) => stage));

  const shownRows = (rows: PipelineRow[], loaded: CardsRequest): PipelineRow[] =>
    pipeViewRows(rows, {
      dateRange: loaded.dateRange,
      filterConfig: listFilterConfig,
      jobCardFilter: loaded.jobCardFilter,
      listFilters: loaded.beside,
      search: loaded.search,
      searchKeys: getViewFilterSearchKeys("pipeline"),
      view: "pipeline",
    });
  /** By place in the stage order, so a column keeps its pages while others fold. */
  const request = (index: number): ColumnRequest | undefined => {
    const stage = stages[index];
    return stage && open.has(stage)
      ? {
          args: pipelineFilters && !waits ? columnArgs(pipelineFilters, beside, mode, stage) : null,
          cards,
          pageSize: PAGE_SIZE[mode],
          scope: scope && `${stage} ${scope}`,
          shownRows,
        }
      : undefined;
  };
  // One call per column of the longest board: hooks may not run in a loop.
  const places = [
    useColumnFeed(request(0)),
    useColumnFeed(request(1)),
    useColumnFeed(request(2)),
    useColumnFeed(request(3)),
    useColumnFeed(request(4)),
    useColumnFeed(request(5)),
    useColumnFeed(request(6)),
  ];
  const feeds = Object.fromEntries(
    stages.flatMap((stage, index) => {
      const feed = places[index];
      return feed && open.has(stage) ? [[stage, feed]] : [];
    })
  );
  return {
    feeds,
    rows: placeRows(mode, feeds).map(({ row }) => row),
    scope: movesScope(cards, scope),
    startStage: startStage ?? "",
  };
}
