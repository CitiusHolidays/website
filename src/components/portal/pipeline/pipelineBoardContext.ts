"use client";

import { createContext } from "react";
import type { PipelineRow } from "./pipelineModel";

/** One open column's own pages of the Queries list. */
export interface PipelineFeed {
  /** Its first cards are on their way, so none does not mean there are none. */
  awaiting: boolean;
  canLoadMore: boolean;
  isLoadingMore: boolean;
  loadMore: () => void;
  rows: readonly PipelineRow[];
  /** Another search or filter is loading, and these cards still answer the last one. */
  updating: boolean;
}

/** Feeds by stage. A column that is not open has none. */
export type PipelineFeeds = Readonly<Record<string, PipelineFeed>>;

export interface PipelineBoardData {
  feeds: PipelineFeeds;
  /** Loaded Queries in board order. */
  rows: readonly PipelineRow[];
  /** Changes with the pipeline, the filters and the search: whatever decides which cards belong. */
  scope: string;
  /** What a phone shows until a stage is picked: the first one with queries. */
  startStage: string;
}

/** The board's cards, read by its columns, its head and the record drawer. */
export const PipelineBoardContext = createContext<PipelineBoardData | undefined>(undefined);
