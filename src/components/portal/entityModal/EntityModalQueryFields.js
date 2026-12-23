"use client";

import {
  Input,
  MAX_QUERY_NOTES_WORDS,
  QueryFilePicker,
  Select,
  Textarea,
} from "@/components/portal/PortalModalForm";
import {
  QUERY_SOURCES,
  SALES_REP_ROLES,
  TICKETING_SCOPE_OPTIONS,
  TRAVEL_TYPES,
} from "@/lib/portal/constants";
import { personChoice } from "@/lib/portal/entityModalLinks";
import {
  assignQueryTeamsButtonLabel,
  canShowAssignQueryTeamsButton,
  getQueryTypeOptions,
  usesSalesInitialAssignmentForm,
} from "@/lib/portal/permissions";
import { propertiesWhen } from "../../../lib/runtimeValues";
import { EntityModalFieldSection } from "./EntityModalFieldSection";

const TICKETING_SCOPE_SELECT_OPTIONS = [
  { label: "Select Ticketing Scope...", value: "" },
  ...TICKETING_SCOPE_OPTIONS.map((scope) => ({ label: scope, value: scope })),
];

const TRAVEL_IN_BATCHES_OPTIONS = [
  { label: "No", value: "No" },
  { label: "Yes", value: "Yes" },
];

/** Where a saved Query's team is changed, by the names of the buttons this person has there. */
function savedHandoffHelp(access, form) {
  const query = {
    contractingOwnerId: form.staffId,
    submittedToContractingAt: form._submittedToContractingAt,
    ticketingOwnerId: form._ticketingOwnerId,
    ticketingScope: form.ticketingScope,
  };
  if (canShowAssignQueryTeamsButton(access, query)) {
    return `To change the Contracting SPOC or Ticketing Scope, press “${assignQueryTeamsButtonLabel(access)}” on the Query.`;
  }
  return usesSalesInitialAssignmentForm(access)
    ? "The Contracting SPOC and Ticketing Scope are set. A head or director can change them with “Assign teams” on the Query."
    : "To choose the Contracting SPOC and Ticketing Scope, press “Submit to Contracting” on the Query, then “Assign teams”.";
}

/** Who the Query goes to first. Once it exists, the Query's own buttons change them and this form only shows them. */
function QueryHandoffFields({ contractingTeamOptions, fieldErrors, form, updateForm }) {
  if (form.entityId) {
    return (
      <>
        <Input label="Contracting SPOC" readOnly value={form._contractingOwnerName ?? ""} />
        <Input label="Ticketing Scope" readOnly value={form.ticketingScope} />
      </>
    );
  }
  return (
    <>
      <Select
        error={fieldErrors.staffId}
        fieldKey="staffId"
        formField="staffId"
        label="Contracting SPOC"
        onChange={updateForm}
        options={[
          { label: "Select Contracting SPOC...", value: "" },
          ...contractingTeamOptions.map((option) => ({
            label: option.label,
            value: option.value,
          })),
        ]}
        value={form.staffId}
      />
      <Select
        error={fieldErrors.ticketingScope}
        fieldKey="ticketingScope"
        formField="ticketingScope"
        label="Ticketing Scope"
        onChange={updateForm}
        options={TICKETING_SCOPE_SELECT_OPTIONS}
        value={form.ticketingScope}
      />
    </>
  );
}

export function EntityModalQueryFields({
  modal,
  form,
  updateForm,
  patchForm,
  access,
  team,
  contractingTeamOptions,
  pendingQueryFiles,
  setPendingQueryFiles,
  fieldErrors = {},
}) {
  const handleSalesOwner = (staffId) => {
    const selected = team.find((member) => String(member.id) === String(staffId));
    patchForm({
      salesOwnerName: selected?.name || "",
      salesOwnerStaffId: staffId,
    });
  };
  const handleTravelInBatches = (value) =>
    patchForm({
      travelInBatches: value,
      ...propertiesWhen(value !== "Yes", () => ({ batchingNotes: "" })),
    });

  if (modal !== "query") {
    return null;
  }

  const salesOwner = personChoice(
    [
      { label: "Current user", value: "" },
      ...team.reduce((options, member) => {
        if (member.roles.some((role) => SALES_REP_ROLES.includes(role))) {
          options.push({ label: member.name, value: member.id });
        }
        return options;
      }, []),
    ],
    {
      id:
        form.salesOwnerStaffId ||
        team.find((member) => member.name === form.salesOwnerName)?.id ||
        "",
      name: form.salesOwnerName,
    }
  );

  return (
    <>
      <EntityModalFieldSection
        description="Identify the client and enquiry source."
        title="Client and contact"
      >
        <Input
          data-entity-modal-autofocus
          error={fieldErrors.clientName}
          fieldKey="clientName"
          formField="clientName"
          label="Client / Company"
          onChange={updateForm}
          required
          value={form.clientName}
        />
        <Input
          formField="contactPerson"
          label="Contact Person"
          onChange={updateForm}
          value={form.contactPerson}
        />
        <Input
          formField="contactMobile"
          label="Mobile"
          onChange={updateForm}
          value={form.contactMobile}
        />
        <Select
          formField="source"
          label="Source"
          onChange={updateForm}
          options={QUERY_SOURCES}
          value={form.source}
        />
        <Select
          label="Sales Rep"
          onChange={handleSalesOwner}
          options={salesOwner.options}
          value={salesOwner.value}
        />
      </EntityModalFieldSection>

      <EntityModalFieldSection
        description="Summarize the request for initial Sales and Contracting review."
        title="Travel requirements"
      >
        <Select
          formField="queryType"
          label="Query Type"
          onChange={updateForm}
          options={getQueryTypeOptions(access)}
          value={form.queryType}
        />
        <Select
          formField="travelType"
          label="Travel Type"
          onChange={updateForm}
          options={TRAVEL_TYPES}
          value={form.travelType}
        />
        <Input
          formField="destination"
          label="Destination"
          onChange={updateForm}
          value={form.destination}
        />
        <Input
          error={fieldErrors.paxCount}
          fieldKey="paxCount"
          formField="paxCount"
          label="No. of Pax"
          onChange={updateForm}
          type="number"
          value={form.paxCount}
        />
        <Input
          error={fieldErrors.travelStartDate}
          fieldKey="travelStartDate"
          formField="travelStartDate"
          label="Travel Date From"
          onChange={updateForm}
          type="date"
          value={form.travelStartDate}
        />
        <Input
          error={fieldErrors.travelEndDate}
          fieldKey="travelEndDate"
          formField="travelEndDate"
          label="Travel Date To"
          onChange={updateForm}
          type="date"
          value={form.travelEndDate}
        />
        <Input
          error={fieldErrors.budgetAmount}
          fieldKey="budgetAmount"
          formField="budgetAmount"
          label="Budget per Person (INR, pre-tax)"
          onChange={updateForm}
          type="number"
          value={form.budgetAmount}
        />
      </EntityModalFieldSection>

      <EntityModalFieldSection
        description={
          form.entityId
            ? savedHandoffHelp(access, form)
            : "Choose the initial Contracting and Ticketing handoff."
        }
        title="Delivery coordination"
      >
        <QueryHandoffFields
          contractingTeamOptions={contractingTeamOptions}
          fieldErrors={fieldErrors}
          form={form}
          updateForm={updateForm}
        />
        <Select
          label="Travel in Series"
          onChange={handleTravelInBatches}
          options={TRAVEL_IN_BATCHES_OPTIONS}
          value={form.travelInBatches || "No"}
        />
        {form.travelInBatches === "Yes" ? (
          <Textarea
            formField="batchingNotes"
            label="Series Details"
            onChange={updateForm}
            value={form.batchingNotes}
          />
        ) : null}
      </EntityModalFieldSection>

      <EntityModalFieldSection
        description="Add notes and files the delivery teams need for their first review."
        title="Notes and files"
      >
        <Textarea
          error={fieldErrors.notes}
          fieldKey="notes"
          formField="notes"
          label="Notes"
          maxWords={MAX_QUERY_NOTES_WORDS}
          onChange={updateForm}
          value={form.notes}
        />
        <div className="md:col-span-2">
          <QueryFilePicker
            files={pendingQueryFiles}
            inputId="new-query-files"
            onChange={setPendingQueryFiles}
          />
        </div>
      </EntityModalFieldSection>
    </>
  );
}
