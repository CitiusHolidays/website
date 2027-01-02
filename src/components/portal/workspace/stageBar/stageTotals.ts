import type { api } from "@convex/_generated/api";

type ServerTotals = (typeof api.crm.queries.stageTotals)["_returnType"];
type StageTotal = ServerTotals["stages"][number]["total"];

/** Either pipeline's totals, as `crm/queries.stageTotals` returns them. */
export interface StageTotals {
  scope: ServerTotals["scope"];
  stages: readonly { stage: string; total: StageTotal }[];
}

interface ShownCount {
  /** What a screen reader hears after the stage name. */
  spoken: string;
  text: string;
  /** Share of the bar, for a stage whose size is known. */
  weight?: number;
}

const NUMBER = new Intl.NumberFormat("en-IN");
const MANY_ROWS = 500;
const CLOSED_STAGES = new Set(["Confirmation", "Lost"]);
const ACTIVE_STAGES = ["Inquiry", "Proposal", "Negotiation", "Confirmation"];
const NOT_AVAILABLE: ShownCount = { spoken: "total not available", text: "–" };

function findTotal(totals: StageTotals | undefined, stage: string) {
  return totals?.stages.find((entry) => entry.stage === stage)?.total;
}

/** The number a stage shows. A total the server could not give is never written as 0. */
export function stageCount(totals: StageTotals | undefined, stage: string): ShownCount {
  const total = findTotal(totals, stage);
  if (!(totals && total)) {
    return { spoken: "loading", text: "" };
  }
  if (total.status === "available") {
    const text = NUMBER.format(total.count);
    return {
      spoken: `${text} ${total.count === 1 ? "query" : "queries"}`,
      text,
      weight: total.count,
    };
  }
  switch (total.reason) {
    case "countsCatchingUp":
      return { spoken: "updating", text: "…" };
    case "notCountedForScope":
    case "notTracked":
      return { spoken: "", text: "" };
    case "tooManyRows":
      return totals.scope === "all" && !CLOSED_STAGES.has(stage)
        ? { spoken: "more than 500 queries", text: "500+", weight: MANY_ROWS }
        : NOT_AVAILABLE;
    default:
      return NOT_AVAILABLE;
  }
}

/** The first stage known to hold queries; blank when all are empty or not counted. */
export function firstFilledStage(totals: StageTotals | undefined, stages: readonly string[]) {
  return stages.find((stage) => (stageCount(totals, stage).weight ?? 0) > 0) ?? "";
}

/** Says in words which stages show a dash. */
export function unavailableTotalsNote(totals: StageTotals | undefined) {
  const stages = (totals?.stages ?? [])
    .filter(({ stage }) => stageCount(totals, stage) === NOT_AVAILABLE)
    .map(({ stage }) => stage);
  return stages.length > 0 ? `Total not available: ${stages.join(", ")}` : "";
}

/**
 * How many Queries the view holds with only this stage picked, when the server counted them all.
 * The list leaves lost Queries out until they are asked for; a board passes every stage it has.
 */
export function queryListTotal(
  totals: StageTotals | undefined,
  stage: string,
  stages: readonly string[] = ACTIVE_STAGES
) {
  let sum = 0;
  for (const name of stage ? [stage] : stages) {
    const total = findTotal(totals, name);
    if (total?.status !== "available") {
      return null;
    }
    sum += total.count;
  }
  return sum;
}
