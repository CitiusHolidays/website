import { api } from "@convex/_generated/api";
import type { MutationCtx } from "@convex/_generated/server";
import type { Colleagues, RecordKind } from "./world.fixture";

/**
 * Every action a screen offers on a record: the flag its row carries for it, and the save it ends in
 * with the smallest real change. The generated test beside this file runs them all, and says what to
 * add here when a screen gets a new action or the server a new save. See docs/ACTION_FLAGS.md.
 */
export interface RecordActionCheck {
  /** Any of these on the row means the action is allowed. */
  flags: readonly string[];
  save: (ctx: MutationCtx, id: string, colleagues: Colleagues) => Promise<object | null>;
}

export const RECORD_ACTIONS = {
  approval: {
    approve: {
      flags: ["canDecide"],
      save: (ctx, approvalId) =>
        ctx.runMutation(api.crm.approvals.decide, { approvalId, status: "Approved" }),
    },
    delete: {
      flags: ["canDelete"],
      save: (ctx, approvalId) => ctx.runMutation(api.crm.approvals.remove, { approvalId }),
    },
    details: {
      flags: ["canDecide"],
      save: (ctx, approvalId) =>
        ctx.runMutation(api.crm.approvals.decide, {
          approvalId,
          decisionNote: "Which meal?",
          status: "Needs Info",
        }),
    },
    reject: {
      flags: ["canDecide"],
      save: (ctx, approvalId) =>
        ctx.runMutation(api.crm.approvals.decide, {
          approvalId,
          decisionNote: "Not a trip cost",
          status: "Rejected",
        }),
    },
  },
  invoice: {
    delete: {
      flags: ["canDelete"],
      save: (ctx, invoiceId) => ctx.runMutation(api.crm.finance.removeInvoice, { invoiceId }),
    },
    edit: {
      flags: ["canEdit"],
      save: (ctx, invoiceId) =>
        ctx.runMutation(api.crm.finance.updateInvoice, { dueDate: "2027-03-01", invoiceId }),
    },
  },
  jobCard: {
    "assign-Contracting": {
      flags: ["canAssignContracting"],
      save: (ctx, jobCardId, { contracting }) =>
        ctx.runMutation(api.crm.jobCards.assignContractingOwner, {
          jobCardId,
          staffId: contracting.id,
        }),
    },
    "assign-Operations": {
      flags: ["canAssignOperations"],
      save: (ctx, jobCardId, { operations }) =>
        ctx.runMutation(api.crm.jobCards.assignOperationsOwner, {
          jobCardId,
          staffId: operations.id,
        }),
    },
    "assign-Ticketing": {
      flags: ["canAssignTicketing"],
      save: (ctx, jobCardId, { ticketing }) =>
        ctx.runMutation(api.crm.ticketing.assignTicketingOwner, {
          jobCardId,
          staffId: ticketing.id,
        }),
    },
    delete: {
      flags: ["canDelete"],
      save: (ctx, jobCardId) => ctx.runMutation(api.crm.jobCards.remove, { jobCardId }),
    },
    edit: {
      flags: ["canEdit"],
      save: (ctx, jobCardId) =>
        ctx.runMutation(api.crm.jobCards.update, { destination: "Ubud", jobCardId }),
    },
    "move-on": {
      flags: ["canMoveOn"],
      save: (ctx, jobCardId) =>
        ctx.runMutation(api.crm.jobCards.updateStatus, { jobCardId, status: "In Operations" }),
    },
    share: {
      flags: ["canShare"],
      save: (ctx, jobCardId, { someone }) =>
        ctx.runMutation(api.crm.jobCards.addCollaborator, { jobCardId, staffId: someone.id }),
    },
    "travel-batch": {
      flags: ["canTravelBatch"],
      save: (ctx, jobCardId) =>
        ctx.runMutation(api.crm.jobCards.createTravelBatch, { confirmedPax: 1, jobCardId }),
    },
    unshare: {
      flags: ["canUnshare"],
      save: (ctx, jobCardId, { someone }) =>
        ctx.runMutation(api.crm.jobCards.removeCollaborator, { jobCardId, staffId: someone.id }),
    },
  },
  leave: {
    approve: {
      flags: ["canApproveFinal", "canApproveHead", "canApproveHr"],
      save: (ctx, leaveId) =>
        ctx.runMutation(api.crm.leave.decide, { leaveId, status: "Approved" }),
    },
    delete: {
      flags: ["canDelete"],
      save: (ctx, leaveId) => ctx.runMutation(api.crm.leave.remove, { leaveId }),
    },
    edit: {
      flags: ["canEdit"],
      save: (ctx, leaveId) => ctx.runMutation(api.crm.leave.update, { leaveId, reason: "Wedding" }),
    },
    reject: {
      flags: ["canReject"],
      save: (ctx, leaveId) =>
        ctx.runMutation(api.crm.leave.decide, { leaveId, status: "Rejected" }),
    },
  },
  query: {
    assign: {
      flags: ["canAssign"],
      save: (ctx, queryId, { contracting }) =>
        ctx.runMutation(api.crm.queries.assignQueryTeams, {
          contractingStaffId: contracting.id,
          queryId,
          ticketingScope: "Domestic",
        }),
    },
    decision: {
      flags: ["canDecide"],
      save: (ctx, queryId) =>
        ctx.runMutation(api.crm.queries.applySalesDecision, {
          lostReason: "Price",
          queryId,
          salesStatus: "Order Lost",
        }),
    },
    delete: {
      flags: ["canDelete"],
      save: (ctx, queryId) => ctx.runMutation(api.crm.queries.remove, { queryId }),
    },
    edit: {
      flags: ["canEdit"],
      save: (ctx, queryId) =>
        ctx.runMutation(api.crm.queries.update, { notes: "Changed", queryId }),
    },
    status: {
      flags: ["canUpdateStatus"],
      save: (ctx, queryId) =>
        ctx.runMutation(api.crm.queries.updateContractingProgress, {
          contractingLandCost: 10,
          queryId,
        }),
    },
    submit: {
      flags: ["canSubmit"],
      save: (ctx, queryId) => ctx.runMutation(api.crm.queries.submitToContracting, { queryId }),
    },
  },
} satisfies Record<RecordKind, Record<string, RecordActionCheck>>;

/** Actions that save nothing on the record, so the server has nothing to refuse. */
export const ACTIONS_WITHOUT_A_SAVE = {
  approval: {},
  invoice: {},
  jobCard: { copy: "copies the code", files: "opens the files, which have rules of their own" },
  leave: {},
  query: {
    files: "opens the files, which have rules of their own",
    itinerary: "opens the itinerary files, which have rules of their own",
  },
} satisfies Record<RecordKind, Record<string, string>>;
