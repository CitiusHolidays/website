"use client";

import { FormNote, Select } from "@/components/portal/PortalModalForm";
import { Button } from "@/components/ui/application-button";
import { assignTeamsQueryPatch } from "@/lib/portal/assignTeamsForm";
import { TICKETING_SCOPE_OPTIONS } from "@/lib/portal/constants";
import { jobCardSelectOptions } from "@/lib/portal/entityModalLinks";
import {
  canAssignContracting,
  canAssignTicketing,
  canHeadAssignQueryTeams,
  usesSalesInitialAssignmentForm,
} from "@/lib/portal/permissions";

/** An assignment can be replaced but not removed, so one that is saved has no empty choice. */
function blankChoice(label, value, saved) {
  return value && saved ? [] : [{ label, value: "" }];
}

function queryOptions(queries) {
  return queries.map((q) => ({
    label: `${q.queryCode} - ${q.clientName}`,
    value: q.id,
  }));
}

/** Choosing another Query replaces the team fields with that Query's own team. */
function queryChangeHandler({ patchForm, queries, updateForm }) {
  return (queryId) => {
    if (patchForm) {
      patchForm(assignTeamsQueryPatch(queryId, queries));
      return;
    }
    updateForm("queryId", queryId);
  };
}

function confirmedQueryOptions(queries) {
  return queries.reduce((options, query) => {
    if (query.salesStatus === "Order Confirmed" || query.contractingStatus === "Order Confirmed") {
      options.push({
        label: `${query.queryCode} - ${query.clientName}`,
        value: query.id,
      });
    }
    return options;
  }, []);
}

export function teamOptionsForIds(team, ids) {
  const idSet = new Set(ids ?? []);
  return team.reduce((options, member) => {
    if (idSet.has(member.id)) {
      options.push({ label: member.name, value: member.id });
    }
    return options;
  }, []);
}

export function AssignContractingFields({
  form,
  updateForm,
  patchForm,
  queries,
  contractingTeamOptions,
}) {
  const handleQueryChange = queryChangeHandler({ patchForm, queries, updateForm });
  return (
    <>
      <Select
        fieldKey="queryId"
        label="Query"
        onChange={handleQueryChange}
        options={queryOptions(queries)}
        required
        value={form.queryId}
      />
      <Select
        formField="staffId"
        label="Contracting SPOC"
        onChange={updateForm}
        options={[
          { label: "Select team member…", value: "" },
          ...contractingTeamOptions.map((o) => ({ label: o.label, value: o.value })),
        ]}
        required
        value={form.staffId}
      />
    </>
  );
}

export function AssignQueryTicketingFields({
  form,
  updateForm,
  patchForm,
  queries,
  ticketingTeamOptions,
}) {
  const handleQueryChange = queryChangeHandler({ patchForm, queries, updateForm });
  return (
    <>
      <Select
        fieldKey="queryId"
        label="Query"
        onChange={handleQueryChange}
        options={queryOptions(queries)}
        required
        value={form.queryId}
      />
      <Select
        formField="ticketingStaffId"
        label="Ticketing SPOC"
        onChange={updateForm}
        options={[
          { label: "Select team member…", value: "" },
          ...ticketingTeamOptions.map((o) => ({ label: o.label, value: o.value })),
        ]}
        required
        value={form.ticketingStaffId}
      />
    </>
  );
}

export function AssignQueryTeamsFields({
  form,
  updateForm,
  patchForm,
  access,
  queries,
  contractingTeamOptions,
  ticketingTeamOptions,
}) {
  const salesInitial = usesSalesInitialAssignmentForm(access);
  const saved = queries.find((query) => query.id === form.queryId);
  const handleQueryChange = queryChangeHandler({ patchForm, queries, updateForm });

  return (
    <>
      <Select
        fieldKey="queryId"
        label="Query"
        onChange={handleQueryChange}
        options={queryOptions(queries)}
        required
        value={form.queryId}
      />
      {(salesInitial || canAssignContracting(access)) && (
        <Select
          formField="staffId"
          label="Contracting SPOC"
          onChange={updateForm}
          options={[
            ...blankChoice("Select contracting…", form.staffId, saved?.contractingOwnerId),
            ...contractingTeamOptions.map((o) => ({
              label: o.label,
              value: o.value,
            })),
          ]}
          required={salesInitial}
          value={form.staffId}
        />
      )}
      {!salesInitial && canHeadAssignQueryTeams(access) && (
        <Select
          formField="ticketingStaffId"
          label="Ticketing SPOC"
          onChange={updateForm}
          options={[
            ...blankChoice("Select ticketing…", form.ticketingStaffId, saved?.ticketingOwnerId),
            ...ticketingTeamOptions.map((o) => ({
              label: o.label,
              value: o.value,
            })),
          ]}
          value={form.ticketingStaffId}
        />
      )}
      <Select
        formField="ticketingScope"
        label="Ticketing Scope"
        onChange={updateForm}
        options={[
          ...blankChoice("Select ticketing scope…", form.ticketingScope, saved?.ticketingScope),
          ...TICKETING_SCOPE_OPTIONS.map((scope) => ({ label: scope, value: scope })),
        ]}
        required={salesInitial}
        value={form.ticketingScope}
      />
      <FormNote>
        {salesInitial
          ? "Choose the Contracting SPOC and Ticketing Scope. Ticketing heads will assign a Ticketing SPOC when needed."
          : "Assign at least one SPOC or update Ticketing Scope. Contracting prepares land/visa costing; ticketing prepares airfare inputs for the proposal."}
      </FormNote>
    </>
  );
}

export function AssignJobCardCreatorFields({
  accountsTeamOptions,
  form,
  patchForm,
  queries,
  updateForm,
}) {
  // Anyone in Accounts can open any Job Card, so the person picked stays with another Query.
  const handleQueryChange = (queryId) => patchForm({ queryId, staffId: form.staffId });
  return (
    <>
      <Select
        fieldKey="queryId"
        label="Query"
        onChange={handleQueryChange}
        options={confirmedQueryOptions(queries)}
        required
        value={form.queryId}
      />
      <Select
        formField="staffId"
        label="Job Card Creator"
        onChange={updateForm}
        options={[
          { label: "Select Accounts member...", value: "" },
          ...accountsTeamOptions.map((o) => ({ label: o.label, value: o.value })),
        ]}
        required
        value={form.staffId}
      />
    </>
  );
}

export function AddProposalCollaboratorFields({ form, updateForm, proposals, team }) {
  return (
    <>
      <Select
        formField="proposalId"
        label="Proposal"
        onChange={updateForm}
        options={[
          { label: "Select proposal...", value: "" },
          ...proposals.map((p) => ({
            label: `${p.proposalCode} - ${p.clientName}`,
            value: p.id,
          })),
        ]}
        required
        value={form.proposalId || form.entityId}
      />
      <Select
        formField="staffId"
        label="Collaborator"
        onChange={updateForm}
        options={[
          { label: "Select team member...", value: "" },
          ...team.map((member) => ({ label: member.name, value: member.id })),
        ]}
        required
        value={form.staffId}
      />
    </>
  );
}

export function RemoveProposalCollaboratorFields({
  form,
  updateForm,
  proposals,
  proposalCollaboratorOptions,
  selectedProposalId,
}) {
  return (
    <>
      <Select
        formField="proposalId"
        label="Proposal"
        onChange={updateForm}
        options={[
          { label: "Select proposal...", value: "" },
          ...proposals.map((p) => ({
            label: `${p.proposalCode} - ${p.clientName}`,
            value: p.id,
          })),
        ]}
        required
        value={selectedProposalId}
      />
      <Select
        formField="staffId"
        label="Collaborator"
        onChange={updateForm}
        options={[{ label: "Select collaborator...", value: "" }, ...proposalCollaboratorOptions]}
        required
        value={form.staffId}
      />
    </>
  );
}

export function AddJobCardCollaboratorFields({
  form,
  updateForm,
  jobCards,
  team,
  handleJobCardSelect,
}) {
  return (
    <>
      <Select
        fieldKey="jobCardId"
        label="Job Card"
        onChange={handleJobCardSelect}
        options={jobCardSelectOptions(jobCards, { required: true })}
        required
        value={form.jobCardId || form.entityId}
      />
      <Select
        formField="staffId"
        label="Collaborator"
        onChange={updateForm}
        options={[
          { label: "Select team member...", value: "" },
          ...team.map((member) => ({ label: member.name, value: member.id })),
        ]}
        required
        value={form.staffId}
      />
    </>
  );
}

export function RemoveJobCardCollaboratorFields({
  form,
  updateForm,
  jobCards,
  jobCardCollaboratorOptions,
  selectedJobCardId,
  handleJobCardSelect,
}) {
  return (
    <>
      <Select
        fieldKey="jobCardId"
        label="Job Card"
        onChange={handleJobCardSelect}
        options={jobCardSelectOptions(jobCards, { required: true })}
        required
        value={selectedJobCardId}
      />
      <Select
        formField="staffId"
        label="Collaborator"
        onChange={updateForm}
        options={[{ label: "Select collaborator...", value: "" }, ...jobCardCollaboratorOptions]}
        required
        value={form.staffId}
      />
    </>
  );
}

export function AssignContractingOwnerFields({
  form,
  updateForm,
  jobCards,
  contractingTeamOptions,
  handleJobCardSelect,
}) {
  return (
    <>
      <Select
        fieldKey="jobCardId"
        label="Job Card"
        onChange={handleJobCardSelect}
        options={jobCardSelectOptions(jobCards, { required: true })}
        required
        value={form.jobCardId}
      />
      <Select
        formField="staffId"
        label="Contracting SPOC"
        onChange={updateForm}
        options={[
          { label: "Select team member…", value: "" },
          ...contractingTeamOptions.map((o) => ({ label: o.label, value: o.value })),
        ]}
        required
        value={form.staffId}
      />
    </>
  );
}

export function AssignOperationsOwnerFields({
  form,
  updateForm,
  jobCards,
  operationsTeamOptions,
  handleJobCardSelect,
}) {
  return (
    <>
      <Select
        fieldKey="jobCardId"
        label="Job Card"
        onChange={handleJobCardSelect}
        options={jobCardSelectOptions(jobCards, { required: true })}
        required
        value={form.jobCardId}
      />
      <Select
        formField="staffId"
        label="Operations SPOC"
        onChange={updateForm}
        options={[
          { label: "Select team member…", value: "" },
          ...operationsTeamOptions.map((o) => ({ label: o.label, value: o.value })),
        ]}
        required
        value={form.staffId}
      />
    </>
  );
}

export function AssignTicketingOwnerFields({
  form,
  updateForm,
  access,
  jobCards,
  ticketingTeamOptions,
  handleJobCardSelect,
}) {
  const handleAssignToMe = () => {
    updateForm("staffId", access.staffId);
  };
  return (
    <>
      <Select
        fieldKey="jobCardId"
        label="Job Card"
        onChange={handleJobCardSelect}
        options={jobCardSelectOptions(jobCards, { required: true })}
        required
        value={form.jobCardId}
      />
      <div className="col-span-full flex flex-wrap items-end gap-2">
        <div className="min-w-60 flex-1">
          <Select
            formField="staffId"
            label="Ticketing SPOC"
            onChange={updateForm}
            options={[
              { label: "Select team member…", value: "" },
              ...ticketingTeamOptions.map((o) => ({
                label: o.label,
                value: o.value,
              })),
            ]}
            required
            value={form.staffId}
          />
        </div>
        {canAssignTicketing(access) && access?.staffId && (
          <Button className="portal-outline-btn" onClick={handleAssignToMe} type="button">
            Assign to me
          </Button>
        )}
      </div>
    </>
  );
}
