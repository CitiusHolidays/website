"use client";

import { api } from "@convex/_generated/api";
import { useMutation } from "convex/react";
import { useState } from "react";
import { Input, Select } from "@/components/portal/PortalModalForm";
import { useReportUnsavedChanges } from "@/components/portal/PortalUnsavedChanges";
import { dayRange, groupName } from "@/lib/portal/tripNeeds";
import { useOperations } from "../operationsContext";
import { useTripGroups } from "../useTrip";
import { PanelForm, type TripPanelProps, useSave } from "./panelParts";

const EMPTY = { contactNo: "", gender: "", givenName: "", surname: "" };
const SEXES = [
  { label: "Choose", value: "" },
  { label: "F (female)", value: "F" },
  { label: "M (male)", value: "M" },
];

export function AddPersonPanel({ trip }: TripPanelProps) {
  const { finish } = useOperations();
  const create = useMutation(api.crm.travellers.create);
  const groups = useTripGroups(trip.jobCardId) ?? [];
  const [draft, setDraft] = useState(EMPTY);
  const fullName = [draft.givenName.trim(), draft.surname.trim()].filter(Boolean).join(" ");
  const save = useSave(fullName || "The new person");
  const [group, setGroup] = useState<string>(trip.travelBatchId ?? "");
  useReportUnsavedChanges(JSON.stringify(draft) !== JSON.stringify(EMPTY));
  const set = (name: keyof typeof EMPTY) => (value: string) =>
    setDraft((now) => ({ ...now, [name]: value }));
  const send = async () => {
    const isSaved = await save.run(() =>
      create({
        ...draft,
        foodPreference: "Veg",
        fullName,
        guestType: "Employee",
        jobCardId: trip.jobCardId,
        // Sent along without having been asked for, so a sheet may still say otherwise.
        notAsked: ["foodPreference", "guestType", "paymentType", "roomType", "visaRequired"],
        paymentType: "Company Paid",
        roomType: "Twin",
        travelBatchId: group || undefined,
        visaRequired: trip.steps.some(({ step }) => step === "visas"),
      })
    );
    if (isSaved) {
      finish({ message: `${fullName} is on the trip.` });
    }
  };
  return (
    <PanelForm
      label="Add"
      onSave={send}
      problems={() => ({ gender: draft.gender ? "" : "Choose F or M, as in the passport." })}
      save={save}
    >
      <h3 className="ops-panel-say">Add a person</h3>
      <p className="ops-why">
        Only for somebody whose passport is not here yet. A passport adds its own person.
      </p>
      <div className="ops-grid">
        <Input
          fieldKey="givenName"
          label="Given names"
          onChange={set("givenName")}
          required
          value={draft.givenName}
        />
        <Input fieldKey="surname" label="Surname" onChange={set("surname")} value={draft.surname} />
        <Select
          fieldKey="gender"
          label="Sex"
          onChange={set("gender")}
          options={SEXES}
          required
          value={draft.gender}
        />
        <Input
          fieldKey="contactNo"
          label="Phone, with country code"
          onChange={set("contactNo")}
          type="tel"
          value={draft.contactNo}
        />
        {groups.length > 1 ? (
          <Select
            fieldKey="travelBatchId"
            label="Group"
            onChange={setGroup}
            options={groups.map((one) => ({
              label: `${groupName(one) || "No group"}, ${dayRange(one.startDate, one.endDate)}`,
              value: one.travelBatchId ?? "",
            }))}
            value={group}
          />
        ) : null}
      </div>
    </PanelForm>
  );
}
