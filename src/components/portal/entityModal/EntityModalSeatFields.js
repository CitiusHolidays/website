"use client";

import { Input, Select, Textarea } from "@/components/portal/PortalModalForm";
import { EntityModalPnrSelect } from "./EntityModalFlightSelect";
import { EntityModalJobCardField } from "./EntityModalJobCardField";

export function EntityModalSeatFields({
  modal,
  form,
  updateForm,

  jobCards,

  travellerOptions,
  pnrOptions,

  handleJobCardSelect,
  handleTravellerSelect,
  handlePnrSelect,
}) {
  return (
    <>
      {modal === "seat" && (
        <>
          <EntityModalJobCardField
            form={form}
            handleJobCardSelect={handleJobCardSelect}
            jobCards={jobCards}
          />
          <Select
            fieldKey="travellerId"
            label="Traveller"
            onChange={handleTravellerSelect}
            options={travellerOptions}
            value={form.travellerId}
          />
          <EntityModalPnrSelect
            form={form}
            handlePnrSelect={handlePnrSelect}
            pnrOptions={pnrOptions}
          />
          <Input
            formField="seatNumber"
            label="Seat Number"
            onChange={updateForm}
            required
            value={form.seatNumber}
          />
          <Select
            formField="seatStatus"
            label="Status"
            onChange={updateForm}
            options={["Available", "Held", "Assigned", "Blocked"]}
            value={form.seatStatus}
          />
          <Textarea formField="notes" label="Notes" onChange={updateForm} value={form.notes} />
        </>
      )}
    </>
  );
}
