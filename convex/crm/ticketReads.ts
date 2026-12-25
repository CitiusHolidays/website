import { listSet, TICKET_SET_STATUSES } from "./figureLists";
import { PERMISSIONS, requireStaff } from "./lib";
import {
  applyCrmCreatedAtIndexRange,
  applyCrmCursorFilters,
  type boundedPaginationOptions,
  compactPageItems,
  mapInBoundedBatches,
  paginateRanges,
} from "./paginationPolicy";
import { publicTicket } from "./ticketingPresentation";
import { createTravellerScopeReader } from "./tourManagerGroupScope";

type TicketStatus = Doc<"tickets">["ticketStatus"];

interface TicketListFilters {
  createdAtFrom?: number;
  createdAtTo?: number;
  jobCardId?: string;
  show?: keyof typeof TICKET_SET_STATUSES;
  ticketStatus?: TicketStatus;
  ticketType?: Doc<"tickets">["ticketType"];
}

/** Every way to read the tickets goes through an index, one range for each status that is asked for. */
function ticketListRanges(ctx: QueryCtx, args: TicketListFilters) {
  const { jobCardId, show, ticketStatus, ticketType } = args;
  const shown: readonly TicketStatus[] = show ? TICKET_SET_STATUSES[show] : [];
  const statuses = ticketStatus ? [ticketStatus] : shown;
  const tickets = () => ctx.db.query("tickets");
  if (statuses.length > 0) {
    return statuses.map((status) =>
      applyCrmCursorFilters(
        tickets()
          .withIndex("by_ticketStatus_and_createdAt", (q) =>
            applyCrmCreatedAtIndexRange(q.eq("ticketStatus", status), args)
          )
          .order("desc"),
        { equals: { jobCardId, ticketType } }
      )
    );
  }
  const source = ticketType
    ? tickets()
        .withIndex("by_ticketType_and_createdAt", (q) =>
          applyCrmCreatedAtIndexRange(q.eq("ticketType", ticketType), args)
        )
        .order("desc")
    : tickets()
        .withIndex("by_createdAt", (q) => applyCrmCreatedAtIndexRange(q, args))
        .order("desc");
  return [applyCrmCursorFilters(source, { equals: { jobCardId } })];
}

export async function handleListTickets(
  ctx: QueryCtx,
  args: TicketListFilters & {
    paginationOpts: Parameters<typeof boundedPaginationOptions>[0];
  }
) {
  const access = await requireStaff(ctx, PERMISSIONS.VIEW_TICKETING);
  const scopeReader = createTravellerScopeReader(ctx, access);
  const page = await paginateRanges(ticketListRanges(ctx, args), args.paginationOpts);
  const set = listSet("tickets", args.show);
  const rows = await mapInBoundedBatches(page.page, async (ticket) => {
    if (set && !set.holds(ticket, "")) {
      return null;
    }
    const [traveller, pnr] = await Promise.all([
      ticket.travellerId ? ctx.db.get("travellers", ticket.travellerId) : null,
      ticket.pnrId ? ctx.db.get("pnrs", ticket.pnrId) : null,
    ]);
    const job = await scopeReader.jobForTraveller(ticket.jobCardId, traveller);
    const travelBatch = traveller?.travelBatchId
      ? await ctx.db.get("travelBatches", traveller.travelBatchId)
      : null;
    return job ? publicTicket(ticket, traveller, pnr, job, travelBatch) : null;
  });
  return { ...page, page: compactPageItems(rows) };
}

export async function handleGetTicketListRow(ctx: QueryCtx, args: { ticketId: string }) {
  const access = await requireStaff(ctx, PERMISSIONS.VIEW_TICKETING);
  const ticketId = ctx.db.normalizeId("tickets", args.ticketId);
  const ticket = ticketId ? await ctx.db.get("tickets", ticketId) : null;
  if (!ticket) {
    return null;
  }
  const [traveller, pnr] = await Promise.all([
    ticket.travellerId ? ctx.db.get("travellers", ticket.travellerId) : null,
    ticket.pnrId ? ctx.db.get("pnrs", ticket.pnrId) : null,
  ]);
  const job = await createTravellerScopeReader(ctx, access).jobForTraveller(
    ticket.jobCardId,
    traveller
  );
  if (!job) {
    return null;
  }
  const travelBatch = traveller?.travelBatchId
    ? await ctx.db.get("travelBatches", traveller.travelBatchId)
    : null;
  return publicTicket(ticket, traveller, pnr, job, travelBatch);
}

import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
