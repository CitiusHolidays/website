"use client";

import { Input, Select } from "@/components/portal/PortalModalForm";
import { JOB_CARD_STATUSES } from "@/lib/portal/constants";
import { personChoice } from "@/lib/portal/entityModalLinks";
import { EntityModalFieldSection } from "./EntityModalFieldSection";
import { EntityModalJobCardField } from "./EntityModalJobCardField";

const UNASSIGNED = { label: "Unassigned", value: "" };

function ownerChoice(teamOptions, id, name) {
  return personChoice([UNASSIGNED, ...teamOptions.map(({ label, value }) => ({ label, value }))], {
    id,
    name,
  });
}

export function EntityModalTravelBatchFields({
  modal,
  form,
  updateForm,
  patchForm,
  jobCards,
  contractingTeamOptions,
  operationsTeamOptions,
  ticketingTeamOptions,
  handleJobCardSelect,
}) {
  const handleContractingOwner = (staffId) => {
    const member = contractingTeamOptions.find((entry) => entry.value === staffId);
    patchForm({
      contractingOwnerId: staffId,
      contractingOwnerName: member?.label || "",
    });
  };
  const handleOperationsOwner = (staffId) => {
    const member = operationsTeamOptions.find((entry) => entry.value === staffId);
    patchForm({
      operationsOwnerId: staffId,
      operationsOwnerName: member?.label || "",
    });
  };
  const handleTicketingOwner = (staffId) => {
    const member = ticketingTeamOptions.find((entry) => entry.value === staffId);
    patchForm({
      ticketingOwnerId: staffId,
      ticketingOwnerName: member?.label || "",
    });
  };

  if (modal !== "travelBatch") {
    return null;
  }

  return (
    <>
      <EntityModalFieldSection title="Series and trip">
        {form.batchReference ? (
          <Input label="Series reference" readOnly value={form.batchReference} />
        ) : null}
        <EntityModalJobCardField
          form={form}
          handleJobCardSelect={handleJobCardSelect}
          jobCards={jobCards}
        />
        <Input
          formField="destination"
          label="Destination"
          onChange={updateForm}
          value={form.destination}
        />
        <Input
          formField="confirmedPax"
          label="Confirmed Pax"
          onChange={updateForm}
          type="number"
          value={form.confirmedPax}
        />
        <Input
          formField="roomCount"
          label="Room Count"
          onChange={updateForm}
          type="number"
          value={form.roomCount}
        />
        <Input
          formField="travelStartDate"
          label="Travel Start"
          onChange={updateForm}
          type="date"
          value={form.travelStartDate}
        />
        <Input
          formField="travelEndDate"
          label="Travel End"
          onChange={updateForm}
          type="date"
          value={form.travelEndDate}
        />
      </EntityModalFieldSection>
      <EntityModalFieldSection title="Team and status">
        <Select
          label="Contracting SPOC"
          onChange={handleContractingOwner}
          {...ownerChoice(
            contractingTeamOptions,
            form.contractingOwnerId,
            form.contractingOwnerName
          )}
        />
        <Select
          label="Operations SPOC"
          onChange={handleOperationsOwner}
          {...ownerChoice(operationsTeamOptions, form.operationsOwnerId, form.operationsOwnerName)}
        />
        <Select
          label="Ticketing SPOC"
          onChange={handleTicketingOwner}
          {...ownerChoice(ticketingTeamOptions, form.ticketingOwnerId, form.ticketingOwnerName)}
        />
        <Input
          formField="tourManagerName"
          label="Tour Manager"
          onChange={updateForm}
          value={form.tourManagerName}
        />
        <Select
          formField="status"
          label="Status"
          onChange={updateForm}
          options={JOB_CARD_STATUSES.map((status) => ({ label: status, value: status }))}
          value={form.status}
        />
      </EntityModalFieldSection>
    </>
  );
}
