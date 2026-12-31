"use client";

import {
  AddJobCardCollaboratorFields,
  AddProposalCollaboratorFields,
  AssignContractingFields,
  AssignContractingOwnerFields,
  AssignJobCardCreatorFields,
  AssignOperationsOwnerFields,
  AssignQueryTeamsFields,
  AssignQueryTicketingFields,
  AssignTicketingOwnerFields,
  RemoveJobCardCollaboratorFields,
  RemoveProposalCollaboratorFields,
  teamOptionsForIds,
} from "./EntityModalAssignFieldSections";

export function EntityModalAssignFields({
  modal,
  form,
  updateForm,
  patchForm,
  access,
  queries,
  proposals,
  jobCards,
  team,
  contractingTeamOptions,
  operationsTeamOptions,
  accountsTeamOptions,
  ticketingTeamOptions,
  handleJobCardSelect,
}) {
  const selectedProposalId = form.proposalId || form.entityId;
  const selectedProposal = proposals.find((proposal) => proposal.id === selectedProposalId);
  const proposalCollaboratorOptions = teamOptionsForIds(
    team,
    selectedProposal?.collaboratorStaffIds
  );
  const selectedJobCardId = form.jobCardId || form.entityId;
  const selectedJobCard = jobCards.find((jobCard) => jobCard.id === selectedJobCardId);
  const jobCardCollaboratorOptions = teamOptionsForIds(team, selectedJobCard?.collaboratorStaffIds);

  const fieldsByModal = new Map([
    [
      "assignContracting",
      <AssignContractingFields
        contractingTeamOptions={contractingTeamOptions}
        form={form}
        patchForm={patchForm}
        queries={queries}
        updateForm={updateForm}
      />,
    ],
    [
      "assignQueryTicketing",
      <AssignQueryTicketingFields
        form={form}
        patchForm={patchForm}
        queries={queries}
        ticketingTeamOptions={ticketingTeamOptions}
        updateForm={updateForm}
      />,
    ],
    [
      "assignQueryTeams",
      <AssignQueryTeamsFields
        access={access}
        contractingTeamOptions={contractingTeamOptions}
        form={form}
        patchForm={patchForm}
        queries={queries}
        ticketingTeamOptions={ticketingTeamOptions}
        updateForm={updateForm}
      />,
    ],
    [
      "assignJobCardCreator",
      <AssignJobCardCreatorFields
        accountsTeamOptions={accountsTeamOptions}
        form={form}
        patchForm={patchForm}
        queries={queries}
        updateForm={updateForm}
      />,
    ],
    [
      "addProposalCollaborator",
      <AddProposalCollaboratorFields
        form={form}
        proposals={proposals}
        team={team}
        updateForm={updateForm}
      />,
    ],
    [
      "removeProposalCollaborator",
      <RemoveProposalCollaboratorFields
        form={form}
        proposalCollaboratorOptions={proposalCollaboratorOptions}
        proposals={proposals}
        selectedProposalId={selectedProposalId}
        updateForm={updateForm}
      />,
    ],
    [
      "addJobCardCollaborator",
      <AddJobCardCollaboratorFields
        form={form}
        handleJobCardSelect={handleJobCardSelect}
        jobCards={jobCards}
        team={team}
        updateForm={updateForm}
      />,
    ],
    [
      "removeJobCardCollaborator",
      <RemoveJobCardCollaboratorFields
        form={form}
        handleJobCardSelect={handleJobCardSelect}
        jobCardCollaboratorOptions={jobCardCollaboratorOptions}
        jobCards={jobCards}
        selectedJobCardId={selectedJobCardId}
        updateForm={updateForm}
      />,
    ],
    [
      "assignContractingOwner",
      <AssignContractingOwnerFields
        contractingTeamOptions={contractingTeamOptions}
        form={form}
        handleJobCardSelect={handleJobCardSelect}
        jobCards={jobCards}
        updateForm={updateForm}
      />,
    ],
    [
      "assignOperationsOwner",
      <AssignOperationsOwnerFields
        form={form}
        handleJobCardSelect={handleJobCardSelect}
        jobCards={jobCards}
        operationsTeamOptions={operationsTeamOptions}
        updateForm={updateForm}
      />,
    ],
    [
      "assignTicketingOwner",
      <AssignTicketingOwnerFields
        access={access}
        form={form}
        handleJobCardSelect={handleJobCardSelect}
        jobCards={jobCards}
        ticketingTeamOptions={ticketingTeamOptions}
        updateForm={updateForm}
      />,
    ],
  ]);

  return fieldsByModal.get(modal) ?? null;
}
