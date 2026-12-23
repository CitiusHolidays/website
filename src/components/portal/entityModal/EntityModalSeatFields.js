"use client";

import { Input, Select, Textarea } from "@/components/portal/PortalModalForm";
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
          <Select
            fieldKey="pnrId"
            label="PNR"
            onChange={handlePnrSelect}
            options={pnrOptions}
            value={form.pnrId}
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
