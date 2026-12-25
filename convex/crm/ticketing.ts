/**
 * Stable public API entry for CRM ticketing.
 * Canonical implementations live in focused pnr*, ticket*, seat*, and ticketing* modules.
 */

import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import { internalMutation, mutation, query } from "../_generated/server";
import { bookingFlightsResultValidator, handleListBookingFlights } from "./bookingFlights";
import { TICKET_ATTENTION_STATUSES as TICKET_ATTENTION_STATUSES_DEFINITION } from "./figureLists";
import {
  deletedCountResultValidator,
  jobCardIdResultValidator,
  pnrIdResultValidator,
  pnrListPageResultValidator,
  pnrListRowResultValidator,
  seatAllocationIdResultValidator,
  seatAllocationListPageResultValidator,
  seatAllocationListRowResultValidator,
  ticketIdResultValidator,
  ticketingDashboardResultValidator,
  ticketListPageResultValidator,
  ticketListRowResultValidator,
} from "./financeTicketingReturnContracts";
import { portalDateRangeValidator } from "./lib";
import {
  handleContinuePnrCleanup,
  pnrCleanupResultValidator,
  pnrCleanupStageValidator,
} from "./pnrCleanup";
import {
  handleCreatePnr,
  handleRemoveManyPnrs,
  handleRemovePnr,
  handleUpdatePnr,
} from "./pnrCommands";
import { handleGetPnrListRow, handleListPnrs } from "./pnrReads";
import {
  handleRemoveManySeatAllocations,
  handleRemoveSeatAllocation,
  handleSaveSeatAllocation,
  handleUpdateSeatAllocation,
} from "./seatCommands";
import { handleGetSeatListRow, handleListSeatAllocations } from "./seatReads";
import { seenArgs } from "./seenValues";
import {
  handleCreateTicket,
  handleRemoveManyTickets,
  handleRemoveTicket,
  handleUpdateTicket,
  handleUpdateTicketStatus,
} from "./ticketCommands";
import { handleAssignTicketingOwner } from "./ticketingAssignmentPolicy";
import { handleDashboard } from "./ticketingDashboardReads";
import {
  foodPreferenceValidator,
  paymentTypeValidator,
  seatStatusValidator,
  ticketStatusValidator,
  ticketTypeValidator,
} from "./ticketingValidators";
import { handleGetTicketListRow, handleListTickets } from "./ticketReads";
import { isTicketAttentionStatus as isTicketAttentionStatusImplementation } from "./ticketStatusPolicy";

export const isTicketAttentionStatus = isTicketAttentionStatusImplementation;
export const TICKET_ATTENTION_STATUSES = TICKET_ATTENTION_STATUSES_DEFINITION;

export const dashboard = query({
  args: {
    dateRange: portalDateRangeValidator,
    referenceNow: v.number(),
  },
  handler: async (ctx, args) => await handleDashboard(ctx, args),
  returns: ticketingDashboardResultValidator,
});

export const listPnrs = query({
  args: {
    createdAtFrom: v.optional(v.number()),
    createdAtTo: v.optional(v.number()),
    jobCardId: v.optional(v.string()),
    paginationOpts: paginationOptsValidator,
    status: v.optional(v.string()),
  },
  handler: handleListPnrs,
  returns: pnrListPageResultValidator,
});

export const getPnrListRow = query({
  args: { pnrId: v.string() },
  handler: handleGetPnrListRow,
  returns: pnrListRowResultValidator,
});

/** The flights of one Job Card for the PNR, ticket and seat forms, and what one PNR has of them. */
export const listBookingFlights = query({
  args: {
    jobCardId: v.string(),
    pnrId: v.optional(v.string()),
    ticketId: v.optional(v.string()),
    travellerId: v.optional(v.string()),
  },
  handler: handleListBookingFlights,
  returns: bookingFlightsResultValidator,
});

export const createPnr = mutation({
  args: {
    airline: v.string(),
    fareType: v.optional(v.string()),
    flightGroupId: v.optional(v.string()),
    jobCardId: v.string(),
    pnrCode: v.string(),
    route: v.string(),
    totalSeats: v.number(),
  },
  handler: handleCreatePnr,
  returns: pnrIdResultValidator,
});

export const updatePnr = mutation({
  args: {
    airline: v.optional(v.string()),
    fareType: v.optional(v.string()),
    flightGroupId: v.optional(v.string()),
    pnrCode: v.optional(v.string()),
    pnrId: v.string(),
    route: v.optional(v.string()),
    ...seenArgs,
    status: v.optional(v.string()),
    totalSeats: v.optional(v.number()),
  },
  handler: handleUpdatePnr,
  returns: pnrIdResultValidator,
});

export const listTickets = query({
  args: {
    createdAtFrom: v.optional(v.number()),
    createdAtTo: v.optional(v.number()),
    jobCardId: v.optional(v.string()),
    paginationOpts: paginationOptsValidator,
    show: v.optional(v.union(v.literal("attention"), v.literal("refundOrCancelled"))),
    ticketStatus: v.optional(ticketStatusValidator),
    ticketType: v.optional(ticketTypeValidator),
  },
  handler: async (ctx, args) => await handleListTickets(ctx, args),
  returns: ticketListPageResultValidator,
});

export const getTicketListRow = query({
  args: { ticketId: v.string() },
  handler: handleGetTicketListRow,
  returns: ticketListRowResultValidator,
});

export const createTicket = mutation({
  args: {
    cabinClass: v.optional(v.string()),
    jobCardId: v.string(),
    mealPreference: v.optional(foodPreferenceValidator),
    paymentType: paymentTypeValidator,
    pnrId: v.optional(v.string()),
    seatNumber: v.optional(v.string()),
    seatPreference: v.optional(v.string()),
    ticketNumber: v.optional(v.string()),
    ticketStatus: ticketStatusValidator,
    ticketType: v.optional(ticketTypeValidator),
    travellerId: v.optional(v.string()),
  },
  handler: handleCreateTicket,
  returns: ticketIdResultValidator,
});

export const updateTicket = mutation({
  args: {
    cabinClass: v.optional(v.string()),
    mealPreference: v.optional(foodPreferenceValidator),
    paymentType: v.optional(paymentTypeValidator),
    pnrId: v.optional(v.string()),
    seatNumber: v.optional(v.string()),
    seatPreference: v.optional(v.string()),
    ...seenArgs,
    ticketId: v.string(),
    ticketNumber: v.optional(v.string()),
    ticketStatus: v.optional(ticketStatusValidator),
    ticketType: v.optional(ticketTypeValidator),
    travellerId: v.optional(v.string()),
  },
  handler: handleUpdateTicket,
  returns: ticketIdResultValidator,
});

export const updateTicketStatus = mutation({
  args: {
    ticketId: v.string(),
    ticketStatus: ticketStatusValidator,
  },
  handler: handleUpdateTicketStatus,
  returns: ticketIdResultValidator,
});

export const removeTicket = mutation({
  args: {
    ticketId: v.string(),
  },
  handler: handleRemoveTicket,
  returns: ticketIdResultValidator,
});

export const removeManyTickets = mutation({
  args: {
    ticketIds: v.array(v.string()),
  },
  handler: handleRemoveManyTickets,
  returns: deletedCountResultValidator,
});

export const listSeatAllocations = query({
  args: {
    jobCardId: v.optional(v.string()),
    paginationOpts: paginationOptsValidator,
    status: v.optional(seatStatusValidator),
  },
  handler: handleListSeatAllocations,
  returns: seatAllocationListPageResultValidator,
});

export const getSeatListRow = query({
  args: { seatAllocationId: v.string() },
  handler: handleGetSeatListRow,
  returns: seatAllocationListRowResultValidator,
});

export const saveSeatAllocation = mutation({
  args: {
    jobCardId: v.string(),
    notes: v.optional(v.string()),
    pnrId: v.optional(v.string()),
    seatNumber: v.string(),
    status: seatStatusValidator,
    travellerId: v.optional(v.string()),
  },
  handler: handleSaveSeatAllocation,
  returns: seatAllocationIdResultValidator,
});

export const updateSeatAllocation = mutation({
  args: {
    notes: v.optional(v.string()),
    pnrId: v.optional(v.string()),
    seatAllocationId: v.string(),
    seatNumber: v.optional(v.string()),
    ...seenArgs,
    status: v.optional(seatStatusValidator),
    travellerId: v.optional(v.string()),
  },
  handler: handleUpdateSeatAllocation,
  returns: seatAllocationIdResultValidator,
});

export const continuePnrCleanup = internalMutation({
  args: {
    pnrId: v.string(),
    stage: pnrCleanupStageValidator,
  },
  handler: handleContinuePnrCleanup,
  returns: pnrCleanupResultValidator,
});

export const removePnr = mutation({
  args: {
    pnrId: v.string(),
  },
  handler: handleRemovePnr,
  returns: pnrIdResultValidator,
});

export const removeManyPnrs = mutation({
  args: {
    pnrIds: v.array(v.string()),
  },
  handler: handleRemoveManyPnrs,
  returns: deletedCountResultValidator,
});

export const assignTicketingOwner = mutation({
  args: {
    jobCardId: v.string(),
    staffId: v.string(),
  },
  handler: handleAssignTicketingOwner,
  returns: jobCardIdResultValidator,
});

export const removeSeatAllocation = mutation({
  args: {
    seatAllocationId: v.string(),
  },
  handler: handleRemoveSeatAllocation,
  returns: seatAllocationIdResultValidator,
});

export const removeManySeatAllocations = mutation({
  args: {
    seatAllocationIds: v.array(v.string()),
  },
  handler: handleRemoveManySeatAllocations,
  returns: deletedCountResultValidator,
});
