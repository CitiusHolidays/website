"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Button } from "@/components/ui/application-button";
import { type Departure, personName, plural, tripSteps, tripThing } from "@/lib/portal/tripNeeds";
import { PassportCheckFacts } from "../../workspace/operations/PassportCheckFields";
import { PassportCheckForm } from "../../workspace/operations/PassportCheckForm";
import { PassportCheckScanPane } from "../../workspace/operations/PassportCheckScanPane";
import { draftOf } from "../../workspace/operations/passportCheckPresentation";
import { hasPicture, usePassportCheck } from "../../workspace/operations/usePassportCheck";
import { useOperations } from "../operationsContext";
import { isToCompare } from "../people/peopleWords";
import { isGoing, type Person, useTripPeople } from "../useTrip";
import { PanelBody, PanelMessage, Problem, type TripPanelProps } from "./panelParts";

/** One passport beside its picture. Apart from the trip around it, so it can be checked by itself. */
export function CompareOne({
  left,
  onNext,
  person,
}: {
  /** How many passports of the trip still wait, this one too. */
  left: number;
  onNext: (message: string) => void;
  person: Person;
}) {
  const run = usePassportCheck([person]);
  const startOnce = useEffectEvent(() => run.start(person));
  const started = useRef("");
  useEffect(() => {
    // Every opening is recorded, so one press opens it once.
    if (started.current !== person.id) {
      started.current = person.id;
      startOnce();
    }
  }, [person.id]);
  const savingRef = useRef(false);
  const { opening } = run;
  if (opening?.error) {
    return (
      <div className="ops-panel-body">
        <Problem>{opening.error}</Problem>
        <Button className="mt-4" onClick={() => run.openAgain()} type="button" variant="outline">
          Try again
        </Button>
      </div>
    );
  }
  if (!opening?.details) {
    return <PanelMessage busy>Opening the passport…</PanelMessage>;
  }
  const { canDecide, driveFileId, fields, hasScan } = opening.details;
  const scanPane = (
    <PassportCheckScanPane
      // Whoever the server opened these details for may read the scan, too.
      downloadOf={hasScan ? person.id : undefined}
      onFail={run.failScan}
      onRetry={run.retryScan}
      onUpload={canDecide ? run.addPicture : undefined}
      scan={opening.scan}
    />
  );
  // The server says who may decide on this trip, whatever the page thinks.
  if (!canDecide) {
    return hasScan || driveFileId || Object.values(fields).some(Boolean) ? (
      <div className="ops-split">
        {scanPane}
        <div className="ops-panel-body">
          <PassportCheckFacts
            details={opening.details}
            draft={draftOf(fields)}
            hasPicture={hasPicture(opening.scan)}
          />
        </div>
      </div>
    ) : (
      <PanelMessage>This traveller has no passport scan or details to check yet.</PanelMessage>
    );
  }
  return (
    <PassportCheckForm
      details={opening.details}
      earlier={opening.earlier}
      hasPicture={hasPicture(opening.scan)}
      heading={
        <>
          <h3 className="ops-panel-say">{personName(opening.traveller.fullName)}</h3>
          <p className="ops-why">
            {left > 0 ? `${left} left. ` : ""}Look hardest at the place of birth and the place of
            issue. Nothing else on the passport confirms them.
          </p>
        </>
      }
      key={opening.id}
      onDecided={(decided) =>
        onNext(
          decided === "verified"
            ? `${personName(person.fullName)} is compared.`
            : `${personName(person.fullName)} waits under To correct.`
        )
      }
      onOpenAgain={run.openAgain}
      reading={opening.reading}
      savingRef={savingRef}
      scanPane={scanPane}
    />
  );
}

function CompareStart({ people, trip }: { people: readonly Person[]; trip: Departure }) {
  const { open, reader } = useOperations();
  const step = tripSteps(trip, reader).find(({ kind }) => kind === "compare");
  const waiting = people.filter(isToCompare);
  const wrong = people.filter(
    ({ passportCheckStatus }) => passportCheckStatus === "correction_required"
  );
  const [first] = waiting;
  return (
    <PanelBody
      title={step?.text ?? "Compare"}
      why={
        first
          ? "Each passport opens beside its picture, one after the other."
          : "A person compares every passport with its picture."
      }
    >
      {first ? (
        <Button
          onClick={() => open(tripThing("compare", trip, first.id))}
          type="button"
          variant="primary"
        >
          Start comparing
        </Button>
      ) : null}
      {wrong.length > 0 ? (
        <>
          <h4 className="ops-sub">{plural(wrong.length, "passport")} to correct</h4>
          <ul className="ops-names">
            {wrong.map((person) => (
              <li key={person.id}>
                <Button
                  className="ops-name"
                  onClick={() => open(tripThing("compare", trip, person.id))}
                  type="button"
                >
                  {personName(person.fullName)}
                </Button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </PanelBody>
  );
}

/** Comparing a passport with its picture, and on to the next one of the trip. */
export function ComparePanel({ id, trip }: TripPanelProps) {
  const { finish } = useOperations();
  const all = useTripPeople(trip.jobCardId, trip.travelBatchId);
  const people = all.people.filter(isGoing);
  const person = people.find((one) => one.id === id);
  // The person stays on show while the list behind changes under a decision.
  const [shown, setShown] = useState(person);
  if (!shown && person) {
    setShown(person);
  }
  if (!id) {
    return <CompareStart people={people} trip={trip} />;
  }
  if (!shown) {
    return all.isComplete ? (
      <PanelMessage>This person is not on the trip any more.</PanelMessage>
    ) : (
      <PanelMessage busy>Opening the passport…</PanelMessage>
    );
  }
  // Opened again to put a mistake right: then it is about this person, and not the next of a row.
  const isAgain = shown.passportCheckStatus === "verified";
  const onNext = (message: string) => {
    if (isAgain) {
      finish({ message, next: tripThing("person", trip, id) });
      return;
    }
    const next = people.find((one) => one.id !== id && isToCompare(one));
    finish({ message, next: next ? tripThing("compare", trip, next.id) : "" });
  };
  const left = isAgain ? 0 : people.filter(isToCompare).length;
  return <CompareOne left={left} onNext={onNext} person={shown} />;
}
