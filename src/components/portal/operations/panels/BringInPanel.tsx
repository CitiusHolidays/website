"use client";

import { useState } from "react";
import { Select } from "@/components/portal/PortalModalForm";
import { SavingFields } from "@/components/portal/SavingFields";
import { tripKey } from "@/lib/portal/tripNeeds";
import { useOperations } from "../operationsContext";
import { PanelBody, PanelMessage } from "./panelParts";
import { SheetReader } from "./SheetReader";

/** The same sheet reader as on a trip, from the table of everybody: here the trip is chosen first. */
export function BringInPanel() {
  const { reader, trips } = useOperations();
  const [key, setKey] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  if (!reader.canEdit) {
    return <PanelMessage>Only Operations can bring in a sheet.</PanelMessage>;
  }
  const trip = trips?.find((one) => tripKey(one) === key);
  // A sheet belongs to the Job Card, so a trip in series is named once.
  const jobs = new Map((trips ?? []).map((one) => [one.jobCardId, one]));
  return (
    <PanelBody title="Bring in a sheet">
      <SavingFields saving={isSaving}>
        <Select
          fieldKey="trip"
          label="Which trip is it for?"
          onChange={setKey}
          options={[
            { label: "Choose a trip", value: "" },
            ...[...jobs.values()].map((one) => ({
              label: `${one.clientName}, ${one.jobCode}`,
              value: tripKey(one),
            })),
          ]}
          value={key}
        />
      </SavingFields>
      {trip ? (
        <div className="mt-6">
          <SheetReader key={key} onSaving={setIsSaving} trip={trip} />
        </div>
      ) : null}
    </PanelBody>
  );
}
