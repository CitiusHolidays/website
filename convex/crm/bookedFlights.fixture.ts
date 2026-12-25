import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { NOW, type World } from "./groupWrites.fixture";

// Synthetic rows by the thousand: more of one kind than the flights of a trip are decided from.

const BY = { createdAt: NOW, createdBy: "someone", updatedAt: NOW };
interface Of {
  flightGroupId: Id<"flightGroups">;
  jobCardId: Id<"jobCards">;
}

const INSERT = {
  flights: (ctx: MutationCtx, { jobCardId }: Of) =>
    ctx.db.insert("flightGroups", {
      ...BY,
      airline: "",
      departureDate: "01/03/2027",
      flightNumber: "",
      jobCardId,
      name: "",
      route: "",
      totalSeats: 0,
    }),
  legs: (ctx: MutationCtx, of: Of, index: number) =>
    ctx.db.insert("flightSegments", {
      ...BY,
      ...of,
      airline: "",
      dateLabel: "20/02/2027",
      departTime: "",
      destination: "",
      flightNumber: "",
      importKey: `more|${index}`,
      origin: "",
      segmentIndex: 100 + index,
      sourceGroupIndex: 0,
      sourceSheet: "",
    }),
  "PNRs with a flight": (ctx: MutationCtx, of: Of, index: number) =>
    ctx.db.insert("pnrs", {
      ...BY,
      ...of,
      airline: "",
      issuedSeats: 0,
      pnrCode: `P${index}`,
      route: "",
      totalSeats: 1,
    }),
  seats: (ctx: MutationCtx, { jobCardId }: Of) =>
    ctx.db.insert("seatAllocations", { ...BY, jobCardId, seatNumber: "1A", status: "Available" }),
};
export type Crowded = keyof typeof INSERT;

export async function crowd(t: World["t"], kind: Crowded, rows: number, of: Of) {
  for (let from = 0; from < rows; from += 1000) {
    const some = Array.from({ length: Math.min(1000, rows - from) }, (_, index) => from + index);
    // biome-ignore lint/performance/noAwaitInLoops: one transaction at a time stays inside its limits.
    await t.run(async (ctx) => {
      await Promise.all(some.map((index) => INSERT[kind](ctx, of, index)));
    });
  }
}
