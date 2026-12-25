"use client";

import { Input, Select } from "@/components/portal/PortalModalForm";
import {
  CABIN_CLASSES,
  FOOD_PREFERENCES,
  PAYMENT_TYPES,
  TICKET_STATUSES,
  TICKET_TYPES,
} from "@/lib/portal/constants";
import { EntityModalFieldSection } from "./EntityModalFieldSection";
import { EntityModalPnrSelect } from "./EntityModalFlightSelect";
import { EntityModalJobCardField } from "./EntityModalJobCardField";

export function EntityModalTicketFields({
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
      {modal === "ticket" && (
        <>
          <EntityModalFieldSection title="Trip and Traveller">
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
              ticketId={form.entityId}
            />
          </EntityModalFieldSection>
          <EntityModalFieldSection title="Ticket">
            <Input
              formField="ticketNumber"
              label="Ticket Number"
              onChange={updateForm}
              value={form.ticketNumber}
            />
            <Select
              formField="ticketType"
              label="Ticket Type"
              onChange={updateForm}
              options={TICKET_TYPES}
              value={form.ticketType}
            />
            <Select
              formField="ticketStatus"
              label="Ticket Status"
              onChange={updateForm}
              options={TICKET_STATUSES}
              value={form.ticketStatus}
            />
            <Select
              formField="paymentType"
              label="Payment Type"
              onChange={updateForm}
              options={PAYMENT_TYPES}
              value={form.paymentType}
            />
          </EntityModalFieldSection>
          <EntityModalFieldSection title="Cabin, meal, and seat">
            <Select
              formField="cabinClass"
              label="Cabin Class"
              onChange={updateForm}
              options={CABIN_CLASSES}
              value={form.cabinClass}
            />
            <Select
              formField="foodPreference"
              label="Meal Preference"
              onChange={updateForm}
              options={FOOD_PREFERENCES}
              value={form.foodPreference}
            />
            <Input
              formField="seatPreference"
              label="Seat Preference"
              onChange={updateForm}
              value={form.seatPreference}
            />
            <Input
              formField="seatNumber"
              label="Seat Number"
              onChange={updateForm}
              value={form.seatNumber}
            />
          </EntityModalFieldSection>
        </>
      )}
    </>
  );
}
