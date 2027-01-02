import { api } from "@convex/_generated/api";
import { useAction, useMutation } from "convex/react";
import { useRef } from "react";
import { useClashMutation } from "@/components/portal/useClashMutation";
import { useDueSoonMutation } from "@/components/portal/useDueSoonMutation";
import { usePassengerSheets, useReplaySafeCommands } from "./usePassengerSheets";

const PORTAL_BULK_DELETE_BATCH_SIZE = 32;

async function runBatchedDelete<Result>(
  ids: string[],
  invoke: (batch: string[]) => Promise<Result>
): Promise<{ deletedCount: number }> {
  const batches = Array.from(
    { length: Math.ceil(ids.length / PORTAL_BULK_DELETE_BATCH_SIZE) },
    (_, index) =>
      ids.slice(index * PORTAL_BULK_DELETE_BATCH_SIZE, (index + 1) * PORTAL_BULK_DELETE_BATCH_SIZE)
  );
  await batches.reduce<Promise<void>>(
    (pending, batch) =>
      pending.then(async () => {
        await invoke(batch);
      }),
    Promise.resolve()
  );
  return { deletedCount: ids.length };
}

export function usePortalWorkspaceMutations() {
  const commandIdsBySubmission = useRef(new Map<string, string>());
  const createQuery = useDueSoonMutation(api.crm.queries.create);
  const updateQuery = useDueSoonMutation(api.crm.queries.update);
  const submitToContractingMutation = useMutation(api.crm.queries.submitToContracting);
  const assignContracting = useDueSoonMutation(api.crm.queries.assignContracting);
  const assignQueryTicketing = useDueSoonMutation(api.crm.queries.assignQueryTicketing);
  const assignQueryTeams = useDueSoonMutation(api.crm.queries.assignQueryTeams);
  const assignJobCardCreator = useDueSoonMutation(api.crm.queries.assignJobCardCreator);
  const setJobCardCreatorAccess = useMutation(api.crm.staff.setJobCardCreatorAccess);
  const assignContractingOwner = useDueSoonMutation(api.crm.jobCards.assignContractingOwner);
  const assignOperationsOwner = useDueSoonMutation(api.crm.jobCards.assignOperationsOwner);
  const assignTicketingOwner = useDueSoonMutation(api.crm.ticketing.assignTicketingOwner);
  const applySalesDecisionMutation = useDueSoonMutation(api.crm.queries.applySalesDecision);
  const updateContractingProgress = useClashMutation(api.crm.queries.updateContractingProgress);
  const moveContractingPipelineStageMutation = useMutation(
    api.crm.queries.moveContractingPipelineStage
  );
  const moveSalesPipelineStageMutation = useDueSoonMutation(api.crm.queries.moveSalesPipelineStage);
  const createProposal = useMutation(api.crm.proposals.create);
  const updateProposal = useClashMutation(api.crm.proposals.update);
  const addProposalCollaborator = useMutation(api.crm.proposals.addCollaborator);
  const removeProposalCollaborator = useMutation(api.crm.proposals.removeCollaborator);
  const sendProposalToSalesMutation = useMutation(api.crm.proposals.sendToSales);
  const createJobCard = useDueSoonMutation(api.crm.jobCards.createFromQuery);
  const updateJobCard = useDueSoonMutation(api.crm.jobCards.update);
  const createTravelBatch = useDueSoonMutation(api.crm.jobCards.createTravelBatch);
  const updateTravelBatch = useDueSoonMutation(api.crm.jobCards.updateTravelBatch);
  const updateJobStatus = useDueSoonMutation(api.crm.jobCards.updateStatus);
  const addJobCardCollaborator = useDueSoonMutation(api.crm.jobCards.addCollaborator);
  const removeJobCardCollaborator = useDueSoonMutation(api.crm.jobCards.removeCollaborator);
  const createTraveller = useMutation(api.crm.travellers.create);
  const updateTraveller = useClashMutation(api.crm.travellers.update);
  const createLeave = useMutation(api.crm.leave.create);
  const updateLeave = useClashMutation(api.crm.leave.update);
  const decideLeave = useMutation(api.crm.leave.decide);
  const removeLeave = useMutation(api.crm.leave.remove);
  const generateQueryUploadUrl = useAction(api.crm.queryAttachmentActions.generateUploadUrl);
  const attachQueryFile = useAction(api.crm.queryAttachmentActions.attachFile);
  const getQueryAttachmentUrl = useAction(api.crm.queryAttachmentActions.getDownloadUrl);
  const removeQueryAttachment = useAction(api.crm.queryAttachmentActions.removeAttachment);
  const generateProposalUploadUrl = useAction(api.crm.proposalAttachmentActions.generateUploadUrl);
  const attachProposalFile = useAction(api.crm.proposalAttachmentActions.attachFile);
  const getProposalAttachmentUrl = useAction(api.crm.proposalAttachmentActions.getDownloadUrl);
  const removeProposalAttachment = useAction(api.crm.proposalAttachmentActions.removeAttachment);
  const generateFinalizedPdfUploadUrl = useAction(
    api.crm.proposalAttachmentActions.generateFinalizedPdfUploadUrl
  );
  const attachFinalizedPdf = useAction(api.crm.proposalAttachmentActions.attachFinalizedPdf);
  const getFinalizedPdfUrl = useAction(api.crm.proposalAttachmentActions.getFinalizedPdfUrl);
  const removeFinalizedPdf = useAction(api.crm.proposalAttachmentActions.removeFinalizedPdf);
  const generateExpenseUploadUrl = useAction(api.crm.expenseAttachmentActions.generateUploadUrl);
  const attachExpenseProof = useAction(api.crm.expenseAttachmentActions.attachProof);
  const getExpenseAttachmentUrl = useAction(api.crm.expenseAttachmentActions.getDownloadUrl);
  const removeExpenseProof = useAction(api.crm.expenseAttachmentActions.removeProof);
  const startStaffOnboarding = useAction(api.crm.staffAction.startStaffOnboarding);
  const createPnr = useMutation(api.crm.ticketing.createPnr);
  const updatePnr = useClashMutation(api.crm.ticketing.updatePnr);
  const commitFlightImport = useMutation(api.crm.imports.commitFlightImport);
  const createTicket = useMutation(api.crm.ticketing.createTicket);
  const updateTicket = useClashMutation(api.crm.ticketing.updateTicket);
  const saveSeat = useMutation(api.crm.ticketing.saveSeatAllocation);
  const updateSeatAllocation = useClashMutation(api.crm.ticketing.updateSeatAllocation);
  const createInvoice = useDueSoonMutation(api.crm.finance.createInvoice);
  const updateInvoice = useDueSoonMutation(api.crm.finance.updateInvoice);
  const createExpense = useMutation(api.crm.finance.createExpense);
  const updateExpense = useClashMutation(api.crm.finance.updateExpense);
  const submitExpenseForApproval = useMutation(api.crm.finance.submitExpenseForApproval);
  const decideExpenseManager = useMutation(api.crm.finance.decideExpenseManager);
  const decideExpenseFinance = useMutation(api.crm.finance.decideExpenseFinance);
  const setExpensePaidBack = useMutation(api.crm.finance.setExpensePaidBack);
  const decideApproval = useMutation(api.crm.approvals.decide);
  const removeApproval = useMutation(api.crm.approvals.remove);
  const upsertStaff = useClashMutation(api.crm.staff.upsertStaff);
  const removeQuery = useDueSoonMutation(api.crm.queries.remove);
  const removeProposal = useMutation(api.crm.proposals.remove);
  const removeJobCard = useDueSoonMutation(api.crm.jobCards.remove);
  const removePnr = useMutation(api.crm.ticketing.removePnr);
  const removeManyPnrsMutation = useMutation(api.crm.ticketing.removeManyPnrs);
  const removeTicket = useMutation(api.crm.ticketing.removeTicket);
  const removeManyTicketsMutation = useMutation(api.crm.ticketing.removeManyTickets);
  const removeSeatAllocation = useMutation(api.crm.ticketing.removeSeatAllocation);
  const removeManySeatAllocationsMutation = useMutation(
    api.crm.ticketing.removeManySeatAllocations
  );
  const removeInvoice = useDueSoonMutation(api.crm.finance.removeInvoice);
  const removeExpense = useMutation(api.crm.finance.removeExpense);
  const removeStaff = useMutation(api.crm.staff.removeStaff);
  const removeNotification = useMutation(api.crm.activity.removeNotification);
  const markNotificationRead = useMutation(api.crm.activity.markNotificationRead);

  const removeManyPnrs = (args: { pnrIds: string[] }) =>
    runBatchedDelete(args.pnrIds, (pnrIds) => removeManyPnrsMutation({ pnrIds }));
  const removeManyTickets = (args: { ticketIds: string[] }) =>
    runBatchedDelete(args.ticketIds, (ticketIds) => removeManyTicketsMutation({ ticketIds }));
  const removeManySeatAllocations = (args: { seatAllocationIds: string[] }) =>
    runBatchedDelete(args.seatAllocationIds, (seatAllocationIds) =>
      removeManySeatAllocationsMutation({ seatAllocationIds })
    );

  const replaySafeCommandId = useReplaySafeCommands(commandIdsBySubmission);

  const sendProposalToSales = async (args: {
    proposalId: string;
    proposalRevision: number;
    queryId: string;
  }) => {
    const signature = `proposal.query_handoff:${args.proposalId}:${args.queryId}:${args.proposalRevision}`;
    const result = await sendProposalToSalesMutation({
      ...args,
      commandId: replaySafeCommandId(signature),
    });
    commandIdsBySubmission.current.delete(signature);
    return result;
  };

  const moveContractingPipelineStage = async (
    args: Omit<Parameters<typeof moveContractingPipelineStageMutation>[0], "commandId">
  ) => {
    const signature = `proposal.query_handoff:${args.proposalId}:${args.queryId}:${args.proposalRevision}`;
    const result = await moveContractingPipelineStageMutation({
      ...args,
      commandId: replaySafeCommandId(signature),
    });
    commandIdsBySubmission.current.delete(signature);
    return result;
  };

  const applySalesDecision = async (
    args: Omit<Parameters<typeof applySalesDecisionMutation>[0], "commandId">
  ) => {
    const confirmationRequested = args.salesStatus === "Order Confirmed";
    if (!confirmationRequested) {
      return await applySalesDecisionMutation(args);
    }
    const signature = `query.order_confirmed.v2:${args.queryId}:${args.proposalId}:${args.proposalRevision}`;
    const result = await applySalesDecisionMutation({
      ...args,
      commandId: replaySafeCommandId(signature),
    });
    commandIdsBySubmission.current.delete(signature);
    return result;
  };

  const {
    commitPassengerImport,
    getPassengerExportDownload,
    previewPassengerImport,
    startPassengerExport,
  } = usePassengerSheets();

  return {
    addJobCardCollaborator,
    addProposalCollaborator,
    applySalesDecision,
    assignContracting,
    assignContractingOwner,
    assignJobCardCreator,
    assignOperationsOwner,
    assignQueryTeams,
    assignQueryTicketing,
    assignTicketingOwner,
    attachExpenseProof,
    attachFinalizedPdf,
    attachProposalFile,
    attachQueryFile,
    commitFlightImport,
    commitPassengerImport,
    createExpense,
    createInvoice,
    createJobCard,
    createLeave,
    createPnr,
    createProposal,
    createQuery,
    createTicket,
    createTravelBatch,
    createTraveller,
    decideApproval,
    decideExpenseFinance,
    decideExpenseManager,
    decideLeave,
    generateExpenseUploadUrl,
    generateFinalizedPdfUploadUrl,
    generateProposalUploadUrl,
    generateQueryUploadUrl,
    getExpenseAttachmentUrl,
    getFinalizedPdfUrl,
    getPassengerExportDownload,
    getProposalAttachmentUrl,
    getQueryAttachmentUrl,
    markNotificationRead,
    moveContractingPipelineStageMutation: moveContractingPipelineStage,
    moveSalesPipelineStageMutation,
    previewPassengerImport,
    removeApproval,
    removeExpense,
    removeExpenseProof,
    removeFinalizedPdf,
    removeInvoice,
    removeJobCard,
    removeJobCardCollaborator,
    removeLeave,
    removeManyPnrs,
    removeManySeatAllocations,
    removeManyTickets,
    removeNotification,
    removePnr,
    removeProposal,
    removeProposalAttachment,
    removeProposalCollaborator,
    removeQuery,
    removeQueryAttachment,
    removeSeatAllocation,
    removeStaff,
    removeTicket,
    saveSeat,
    sendProposalToSales,
    setExpensePaidBack,
    setJobCardCreatorAccess,
    startPassengerExport,
    startStaffOnboarding,
    submitExpenseForApproval,
    submitToContractingMutation,
    updateContractingProgress,
    updateExpense,
    updateInvoice,
    updateJobCard,
    updateJobStatus,
    updateLeave,
    updatePnr,
    updateProposal,
    updateQuery,
    updateSeatAllocation,
    updateTicket,
    updateTravelBatch,
    updateTraveller,
    upsertStaff,
  };
}
