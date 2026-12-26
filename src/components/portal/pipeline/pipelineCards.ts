import { getQueryAttentionLabel, timeInStage } from "@/lib/portal/queryListPresentation";
import { getPipelineCardStage } from "@/lib/portal/salesPipelinePolicy";
import { personInitials, shortDestination, shortTravelDates } from "@/lib/portal/shortText";
import { type PipelineMode, type PipelineRow, type PlacedRow, stageStampOf } from "./pipelineModel";
import { isPipelineCardLocked, pipelineMoveTargets } from "./pipelineMoveRules";

/** What a card shows. Plain values only, so a card redraws when one of them changes and not before. */
export interface PipelineCardFacts {
  /** Why the Query needs someone, as Sales Queries says it. */
  attention: string | null;
  canMove: boolean;
  client: string;
  code: string;
  dates: string;
  datesShort: string;
  destination: string;
  destinationShort: string;
  id: string;
  mode: PipelineMode;
  owner: string;
  /** Empty when nobody owns the Query. */
  ownerInitials: string;
  pax: number;
  /** Moved here on screen, and not yet confirmed by the server. */
  pending: boolean;
  stage: string;
  time: string | null;
}

function attentionOf(row: PipelineRow) {
  // A lost Query waits for nobody.
  return getPipelineCardStage(row) === "Lost" ? null : getQueryAttentionLabel(row);
}

/** The cards of each stage, in the order the rows were placed. */
export function pipelineColumnCards({
  mode,
  moveEnabled,
  placed,
  today,
}: {
  mode: PipelineMode;
  moveEnabled: boolean;
  placed: readonly PlacedRow[];
  today: string;
}) {
  const cards = new Map<string, PipelineCardFacts[]>();
  for (const { pending, row, stage } of placed) {
    const dates = shortTravelDates(row.travelStartDate, row.travelEndDate, today);
    const destination = shortDestination(row.destination ?? "");
    const owner = row.salesOwnerName ?? "";
    const card = {
      attention: attentionOf(row),
      canMove:
        moveEnabled &&
        !isPipelineCardLocked(mode, row) &&
        pipelineMoveTargets(mode, stage).length > 0,
      client: row.clientName || "Unnamed client",
      code: row.queryCode ?? "",
      dates: dates?.full ?? "",
      datesShort: dates?.short ?? "",
      destination: destination.full,
      destinationShort: destination.short,
      id: row.id,
      mode,
      owner,
      ownerInitials: personInitials(owner),
      pax: row.paxCount ?? 0,
      pending,
      stage,
      time: timeInStage(stageStampOf(mode, row) || null, today),
    };
    const column = cards.get(stage);
    if (column) {
      column.push(card);
    } else {
      cards.set(stage, [card]);
    }
  }
  return cards;
}
