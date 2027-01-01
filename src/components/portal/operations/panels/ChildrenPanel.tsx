"use client";

import { api } from "@convex/_generated/api";
import { useState } from "react";
import { Select } from "@/components/portal/PortalModalForm";
import { useReportUnsavedChanges } from "@/components/portal/PortalUnsavedChanges";
import { useClashMutation } from "@/components/portal/useClashMutation";
import { Checkbox } from "@/components/ui/application-checkbox";
import { personName } from "@/lib/portal/tripNeeds";
import { inTurn } from "../inTurn";
import { useOperations } from "../operationsContext";
import { isGoing, type Person, useTripPeople } from "../useTrip";
import { PanelForm, PanelMessage, type TripPanelProps, useSave } from "./panelParts";

interface ChildDraft {
  consent: boolean;
  guardian: string;
}

function ChildrenForm({ adults, kids }: { adults: readonly Person[]; kids: readonly Person[] }) {
  const { finish } = useOperations();
  const update = useClashMutation(api.crm.travellers.update);
  const save = useSave();
  const [typed, setTyped] = useState<Readonly<Record<string, ChildDraft>>>({});
  useReportUnsavedChanges(Object.keys(typed).length > 0);
  /** Somebody with the same surname is filled in, for a person to agree to. */
  const draftOf = (child: Person): ChildDraft =>
    typed[child.id] ?? {
      consent: child.parentalConsent !== null,
      guardian:
        child.guardians[0]?.id ??
        adults.find(({ surname }) => surname !== "" && surname === child.surname)?.id ??
        "",
    };
  const change = (child: Person, part: Partial<ChildDraft>) =>
    setTyped({ ...typed, [child.id]: { ...draftOf(child), ...part } });
  const send = async () => {
    const isSaved = await save.run(() =>
      inTurn(kids, (child) => {
        const { consent, guardian } = draftOf(child);
        const others = child.guardians.slice(1).map(({ id }) => id);
        return update({
          guardianTravellerIds: guardian
            ? [guardian, ...others.filter((id) => id !== guardian)]
            : [],
          parentalConsentNote: child.parentalConsent?.note ?? "",
          parentalConsentReceived: consent,
          travellerId: child.id,
        });
      })
    );
    if (isSaved) {
      finish({ message: "The children are saved." });
    }
  };
  const options = [
    { label: "Nobody yet", value: "" },
    ...adults.map(({ fullName, id }) => ({ label: personName(fullName), value: String(id) })),
  ];
  return (
    <PanelForm label="Save" onSave={send} save={save}>
      <h3 className="ops-panel-say">
        Who looks after the {kids.length === 1 ? "child" : "children"}?
      </h3>
      <p className="ops-why">
        Somebody with the same surname is filled in. Change it if that is wrong.
      </p>
      <ul className="ops-children">
        {kids.map((child) => {
          const draft = draftOf(child);
          return (
            <li key={child.id}>
              <Select
                fieldKey={`guardian-${child.id}`}
                label={`Parent or guardian of ${personName(child.fullName)}`}
                onChange={(guardian: string) => change(child, { guardian })}
                options={options}
                value={draft.guardian}
              />
              <label className="ops-tick" htmlFor={`consent-${child.id}`}>
                <Checkbox
                  checked={draft.consent}
                  id={`consent-${child.id}`}
                  onCheckedChange={(checked) => change(child, { consent: checked === true })}
                />
                <span>
                  The parent's consent for {personName(child.givenName || child.fullName)} is here
                </span>
              </label>
            </li>
          );
        })}
      </ul>
    </PanelForm>
  );
}

export function ChildrenPanel({ trip }: TripPanelProps) {
  const { isComplete, people } = useTripPeople(trip.jobCardId, trip.travelBatchId);
  const going = people.filter(isGoing);
  const kids = going.filter(({ isMinor }) => isMinor === true);
  if (!isComplete || kids.length === 0) {
    return (
      <PanelMessage busy={!isComplete}>
        {isComplete ? "There are no children on this trip." : "Opening…"}
      </PanelMessage>
    );
  }
  return <ChildrenForm adults={going.filter(({ isMinor }) => isMinor !== true)} kids={kids} />;
}
