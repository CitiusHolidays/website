"use client";

import { Input, Select, Textarea } from "@/components/portal/PortalModalForm";
import { jobCardSelectOptions, personChoice } from "@/lib/portal/entityModalLinks";
import { EntityModalTravelBatchSelect } from "./EntityModalTravelBatchSelect";

export function EntityModalTourManagerFields({
  modal,
  form,
  updateForm,

  jobCards,

  tourManagerOptions,

  handleJobCardSelect,

  handleStaffSelect,
}) {
  const handleTourManager = (value) => handleStaffSelect("staffId", value);
  const tourManager = personChoice(
    [
      { label: "Select tour manager…", value: "" },
      ...tourManagerOptions.map(({ label, value }) => ({ label, value })),
    ],
    { id: form.staffId, name: form.entityId ? form.tourManagerName : "" }
  );
  return (
    <>
      {modal === "tourManager" && (
        <>
          <Select
            fieldKey="jobCardId"
            label="Job Card"
            onChange={handleJobCardSelect}
            options={jobCardSelectOptions(jobCards, { required: true })}
            required
            value={form.jobCardId}
          />
          {form.jobCardId ? (
            <EntityModalTravelBatchSelect form={form} updateForm={updateForm} />
          ) : null}
          <Select
            fieldKey="staffId"
            label="Tour Manager"
            onChange={handleTourManager}
            options={tourManager.options}
            required
            value={tourManager.value}
          />
          <Input
            formField="staffEmail"
            label="Email"
            onChange={updateForm}
            value={form.staffEmail}
          />
          <Input formField="paidBy" label="Phone" onChange={updateForm} value={form.paidBy} />
          <Input
            formField="travelStartDate"
            label="Available Date"
            onChange={updateForm}
            type="date"
            value={form.travelStartDate}
          />
          <Textarea
            formField="reportingInstructions"
            label="Reporting Instructions"
            onChange={updateForm}
            value={form.reportingInstructions || ""}
          />
          <Textarea formField="notes" label="Notes" onChange={updateForm} value={form.notes} />
        </>
      )}
    </>
  );
}
