import {
  hasFiltersBesideStage,
  selectedLeadStage,
  withLeadStage,
} from "@/lib/portal/leadStageFilter";
import { type PipelineMode, pipelineStages } from "./pipelineModel";

interface BoardStageInput {
  dateRange: { from?: string | null; to?: string | null };
  listFilters: Record<string, string>;
  pipelineMode?: PipelineMode;
  search: string;
  setLeadStage: (stage: string) => void;
  setListFilterValue: (field: string, value: string) => void;
}

/** The stage the board's bar has picked, how to pick another, and the filters beside it. */
export function boardStage(workspace: BoardStageInput) {
  const { dateRange, listFilters, pipelineMode: mode = "sales", search } = workspace;
  if (mode === "sales") {
    // Order Lost is the picked stage only while no Lead stage is: then it is a filter beside one.
    const { leadStage, ...besideLeadStage } = listFilters;
    return {
      beside: leadStage ? besideLeadStage : withLeadStage(listFilters, ""),
      label: "Lead stage",
      pick: workspace.setLeadStage,
      picked: selectedLeadStage(listFilters),
      stages: pipelineStages(mode),
      totalsHidden: hasFiltersBesideStage(workspace),
    };
  }
  const { contractingStatus: picked = "", ...beside } = listFilters;
  return {
    beside,
    label: "Contracting status",
    pick: (stage: string) => workspace.setListFilterValue("contractingStatus", stage),
    picked,
    stages: pipelineStages(mode),
    totalsHidden: Boolean(
      search.trim() || dateRange.from || dateRange.to || Object.values(beside).some(Boolean)
    ),
  };
}
