"use client";

import { EntityModalShell } from "@/components/portal/entityModal/EntityModalShell";
import { getEntityModalTitle } from "@/components/portal/entityModal/entityModalTitles";
import { useEntityModalEdits } from "@/components/portal/entityModal/useEntityModalEdits";
import { useEntityModalLinking } from "@/components/portal/entityModal/useEntityModalLinking";
import { useLinkedQuerySearch } from "@/components/portal/entityModal/useLinkedQuerySearch";
import { CONTRACTING_TEAM_ROLES, TICKETING_TEAM_ROLES } from "@/lib/portal/constants";
import {
  linkedPnrOptions,
  linkedTravellerOptions,
  withSavedLink,
} from "@/lib/portal/entityModalLinks";
import { modalFieldProblems } from "@/lib/portal/formValidation";
import { calculateLeaveRequestImpact } from "@/lib/portal/leavePolicy";
import { teamSelectOptions } from "@/lib/portal/permissions";

const EMPTY_ARRAY = [];

export function EntityModal({
  modal,
  form,
  updateForm: applyFieldUpdate,
  patchForm: applyFormPatch,
  submit,
  close,
  error,
  fieldErrors = {},
  isSaving,
  queries = EMPTY_ARRAY,
  proposals = EMPTY_ARRAY,
  jobCards = EMPTY_ARRAY,
  travellers = EMPTY_ARRAY,
  visas = EMPTY_ARRAY,
  pnrs = EMPTY_ARRAY,
  team = EMPTY_ARRAY,
  leaveBalances,
  travellersWithoutVisa,
  pendingQueryFiles,
  setPendingQueryFiles,
  pendingProposalFiles,
  setPendingProposalFiles,
  pendingExpenseProofFiles,
  setPendingExpenseProofFiles,
  generateQueryUploadUrl,
  attachQueryFile,
  getQueryAttachmentUrl,
  removeQueryAttachment,
  generateProposalUploadUrl,
  attachProposalFile,
  getProposalAttachmentUrl,
  removeProposalAttachment,
  generateFinalizedPdfUploadUrl,
  attachFinalizedPdf,
  getFinalizedPdfUrl,
  removeFinalizedPdf,

  has,
  access,
  leaveHeadApproverCandidates = EMPTY_ARRAY,
}) {
  const { edited, patchForm, updateForm } = useEntityModalEdits({
    form,
    modal,
    patchForm: applyFormPatch,
    updateForm: applyFieldUpdate,
  });
  const hasPendingFiles = [pendingQueryFiles, pendingProposalFiles, pendingExpenseProofFiles].some(
    (files) => files?.length > 0
  );
  const leaveHeadApproverOptions = [
    { label: "Use leave matrix default", value: "" },
    ...leaveHeadApproverCandidates.map((member) => ({
      label: member.label,
      value: member.id,
    })),
  ];
  const contractingTeamOptions = teamSelectOptions(team, CONTRACTING_TEAM_ROLES);
  const operationsTeamOptions = teamSelectOptions(team, [
    "Operations",
    "Operations Head",
    "Operations Cement",
  ]);
  const accountsTeamOptions = teamSelectOptions(team, ["Accounts", "Accounts Head"]);
  const ticketingTeamOptions = teamSelectOptions(team, TICKETING_TEAM_ROLES);
  const tourManagerOptions = teamSelectOptions(team, ["Tour Manager"]);
  const travellerOptions = withSavedLink(
    linkedTravellerOptions(travellers, form.jobCardId),
    form._savedTraveller,
    form.travellerId
  );
  const pnrOptions = withSavedLink(
    linkedPnrOptions(pnrs, form.jobCardId),
    form._savedPnr,
    form.pnrId
  );
  const selectedLeaveStaff =
    team.find((member) => member.id === form.staffId) ||
    team.find((member) => member.id === access?.staffId) ||
    {};
  const leaveBalanceEntries = [];
  const leaveBalanceRows = Array.isArray(leaveBalances) ? [] : null;
  for (const row of leaveBalances || []) {
    if (!form.staffId || row.staffId === form.staffId) {
      leaveBalanceEntries.push([row.leaveType, row.availableDays]);
      leaveBalanceRows?.push(row);
    }
  }
  const leaveBalanceMap = Object.fromEntries(leaveBalanceEntries);
  const leaveImpact =
    modal === "leave_create" && form.startDate && form.endDate
      ? calculateLeaveRequestImpact({
          approved: form._approvedLeave,
          balances: leaveBalanceMap,
          employmentStatus: selectedLeaveStaff.employmentStatus || "Confirmed",
          endDate: form.endDate,
          joiningDate: selectedLeaveStaff.joiningDate || "",
          leaveType: form.leaveType,
          startDate: form.startDate,
        })
      : null;

  const linkedSearch = useLinkedQuerySearch();
  const listed = new Set(queries.map((query) => query.id));
  const linkableQueries =
    modal === "proposal"
      ? [...queries, ...linkedSearch.rows.filter((query) => !listed.has(query.id))]
      : queries;
  const linking = useEntityModalLinking({
    form,
    jobCards,
    modal,
    patchForm,
    pnrs,
    proposals,
    queries: linkableQueries,
    team,
    travellers,
    travellersWithoutVisa,
    updateForm,
    visas,
  });

  const title = getEntityModalTitle(modal, form, has, access);
  const lifecycleQuery = queries?.find((entry) => entry.id === (form.entityId || form.queryId));
  const lifecycleProposal = proposals?.find((entry) => entry.id === form.entityId);
  const lifecycleJobCard = jobCards?.find((entry) => entry.id === form.entityId);

  const primaryProps = {
    access,
    accountsTeamOptions,
    attachFinalizedPdf,
    attachProposalFile,
    attachQueryFile,
    contractingTeamOptions,
    fieldErrors,
    form,
    generateFinalizedPdfUploadUrl,
    generateProposalUploadUrl,
    generateQueryUploadUrl,
    getFinalizedPdfUrl,
    getProposalAttachmentUrl,
    getQueryAttachmentUrl,
    has,
    jobCards,
    modal,
    operationsTeamOptions,
    patchForm,
    pendingProposalFiles,
    pendingQueryFiles,
    proposals,
    queries: linkableQueries,
    queryFinder: linkedSearch.finder,
    removeFinalizedPdf,
    removeProposalAttachment,
    removeQueryAttachment,
    setPendingProposalFiles,
    setPendingQueryFiles,
    team,
    ticketingTeamOptions,
    updateForm,
    ...linking,
  };

  const secondaryProps = {
    access,
    fieldErrors,
    form,
    handleJobCardSelect: linking.handleJobCardSelect,
    handlePnrSelect: linking.handlePnrSelect,
    handleStaffSelect: linking.handleStaffSelect,
    handleTravellerSelect: linking.handleTravellerSelect,
    handleVisaRecordSelect: linking.handleVisaRecordSelect,
    has,
    jobCards,
    leaveBalanceRows,
    leaveHeadApproverOptions,
    leaveImpact,
    modal,
    patchForm,
    pendingExpenseProofFiles,
    pnrOptions,
    pnrs,
    setPendingExpenseProofFiles,
    team,
    tourManagerOptions,
    travellerOptions,
    travellers,
    travellersWithoutVisa,
    updateForm,
    visas,
  };

  return (
    <EntityModalShell
      close={close}
      detailState={form._focusedDetailState}
      error={error}
      fieldErrors={fieldErrors}
      fieldProblems={() => modalFieldProblems(modal, form, { access, has })}
      isSaving={isSaving}
      lifecycleJobCard={lifecycleJobCard}
      lifecycleProposal={lifecycleProposal}
      lifecycleQuery={lifecycleQuery}
      modal={modal}
      primaryProps={primaryProps}
      secondaryProps={secondaryProps}
      subject={form._decidedRequest}
      submit={submit}
      title={title}
      unsaved={edited || hasPendingFiles}
    />
  );
}
