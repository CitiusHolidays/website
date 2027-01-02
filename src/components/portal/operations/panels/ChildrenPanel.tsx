"use client";

import { api } from "@convex/_generated/api";
import type { SeenValues } from "@convex/crm/seenValues";
import type { FunctionArgs } from "convex/server";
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
import { useSaveAgain } from "./useSaveAgain";

/** What this person changed of one child, with what was stored when they first touched it. */
interface ChildChange {
  consent?: { noteSeen: string; seen: boolean; value: boolean };
  guardian?: { othersSeen: readonly string[]; seen: string; value: string };
}
type ChildFields = Omit<FunctionArgs<typeof api.crm.travellers.update>, "travellerId">;

const guardianIdsOf = (child: Person) => child.guardians.map(({ id }) => String(id));
const hasConsent = (child: Person) => child.parentalConsent !== null;

function guardianFields(
  child: Person,
  { othersSeen, seen, value }: Required<ChildChange>["guardian"]
) {
  // "Nobody yet" means the second guardian too. Any other choice leaves that one as it is now.
  const others = value ? guardianIdsOf(child).slice(1) : othersSeen;
  return {
    next: value ? [value, ...others.filter((id) => id !== value)] : [],
    seen: [seen, ...others].filter(Boolean),
  };
}

/** Only what this person changed of a child, with what they saw before. Null when that is nothing. */
function changesOf(child: Person, { consent, guardian }: ChildChange): ChildFields | null {
  const fields: ChildFields = {};
  const seen: SeenValues = {};
  if (guardian && guardian.value !== guardian.seen) {
    const change = guardianFields(child, guardian);
    fields.guardianTravellerIds = change.next;
    seen.guardianTravellerIds = change.seen;
  }
  if (consent) {
    fields.parentalConsentReceived = consent.value;
    seen.parentalConsentReceived = consent.seen;
    if (!consent.value) {
      // The note goes with the consent, so nobody's newer note goes unseen.
      seen.parentalConsentNote = consent.noteSeen;
    }
  }
  return Object.keys(fields).length > 0 ? { ...fields, seen } : null;
}

function ChildrenForm({ adults, kids }: { adults: readonly Person[]; kids: readonly Person[] }) {
  const { finish } = useOperations();
  const update = useClashMutation(api.crm.travellers.update);
  const updateAgain = useSaveAgain(update, ({ travellerId }) => travellerId);
  const save = useSave(kids.map(({ fullName }) => personName(fullName)).join(", "));
  const [changed, setChanged] = useState<Readonly<Record<string, ChildChange>>>({});
  const typedFor = (child: Person) => changesOf(child, changed[child.id] ?? {});
  useReportUnsavedChanges(kids.some((child) => typedFor(child) !== null));
  /** Somebody with the same surname, for a person to agree to, as long as no guardian is stored. */
  const suggestedFor = (child: Person) =>
    child.guardians.length === 0 && !changed[child.id]?.guardian
      ? (adults.find(({ surname }) => surname !== "" && surname === child.surname)?.id ?? "")
      : "";
  const change = (child: Person, part: ChildChange) =>
    setChanged((now) => ({ ...now, [child.id]: { ...now[child.id], ...part } }));
  const chooseGuardian = (child: Person, value: string) => {
    const [seen = "", ...othersSeen] = guardianIdsOf(child);
    change(child, { guardian: { othersSeen, seen, ...changed[child.id]?.guardian, value } });
  };
  const tickConsent = (child: Person, value: boolean) => {
    const before = changed[child.id]?.consent ?? {
      noteSeen: child.parentalConsent?.note ?? "",
      seen: hasConsent(child),
    };
    // Put back as it was, it is not theirs any more, and shows what is stored.
    change(child, { consent: value === before.seen ? undefined : { ...before, value } });
  };
  /** From here on a choice that is saved stands for what is stored, when the next child is refused. */
  const keepAsSaved = (child: Person) =>
    setChanged((now) => {
      const guardian = now[child.id]?.guardian;
      return {
        ...now,
        [child.id]: guardian ? { guardian: { ...guardian, seen: guardian.value } } : {},
      };
    });
  const sendOne = async (child: Person) => {
    const typed = typedFor(child);
    const suggested = suggestedFor(child);
    if (typed) {
      await updateAgain({ ...typed, travellerId: child.id });
      keepAsSaved(child);
    }
    if (suggested) {
      // Nobody chose it, so it never replaces a guardian somebody set meanwhile, however often it is sent.
      await update({
        guardianTravellerIds: [suggested],
        seen: { guardianTravellerIds: [] },
        travellerId: child.id,
      });
    }
  };
  const send = async () => {
    const isSaved = await save.run(() => inTurn(kids, sendOne));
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
          const { consent, guardian } = changed[child.id] ?? {};
          return (
            <li key={child.id}>
              <Select
                fieldKey={`guardian-${child.id}`}
                label={`Parent or guardian of ${personName(child.fullName)}`}
                onChange={(value: string) => chooseGuardian(child, value)}
                options={options}
                value={guardian?.value ?? (guardianIdsOf(child)[0] || suggestedFor(child))}
              />
              <label className="ops-tick" htmlFor={`consent-${child.id}`}>
                <Checkbox
                  checked={consent?.value ?? hasConsent(child)}
                  id={`consent-${child.id}`}
                  onCheckedChange={(checked) => tickConsent(child, checked === true)}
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
