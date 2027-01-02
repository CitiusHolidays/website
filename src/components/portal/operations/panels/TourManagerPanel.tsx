"use client";

import { api } from "@convex/_generated/api";
import { useRef, useState } from "react";
import { usePortalConfirm } from "@/components/portal/PortalConfirmDialog";
import { Textarea } from "@/components/portal/PortalModalForm";
import { useReportUnsavedChanges } from "@/components/portal/PortalUnsavedChanges";
import { SavingFields } from "@/components/portal/SavingFields";
import { useAnswerInView } from "@/components/portal/useAnswerInView";
import { useDueSoonMutation } from "@/components/portal/useDueSoonMutation";
import { Button } from "@/components/ui/application-button";
import { type Departure, dayRange, tripName } from "@/lib/portal/tripNeeds";
import { propertiesWhen } from "@/lib/runtimeValues";
import { useOperations } from "../operationsContext";
import {
  type Assignment,
  isAssignedTo,
  type Manager,
  useAssignments,
  useManagers,
} from "../useManagers";
import { PanelBody, PanelMessage, Problem, type TripPanelProps, useSave } from "./panelParts";
import { useSaveAgain } from "./useSaveAgain";
import { useSeenVersion, versionSent } from "./useSeenVersion";

/** "Farah Khan", "Farah Khan and Omar Ali" */
const listOf = (names: readonly string[]) =>
  names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : (names[0] ?? "");

const isOverlap = (left: Departure, right: Departure) =>
  Boolean(left.startDate && right.startDate) &&
  (left.startDate ?? "") <= (right.endDate ?? right.startDate ?? "") &&
  (left.endDate ?? left.startDate ?? "") >= (right.startDate ?? "");

/** What was typed in a field, with the words it was typed over. */
function useTyped(saved: string) {
  const [typed, setTyped] = useState<{ seen: string; text: string } | null>(null);
  const seen = typed?.seen ?? saved;
  const text = typed?.text ?? seen;
  return {
    clear: () => setTyped(null),
    isChanged: text !== seen,
    seen,
    text,
    type: (next: string) => setTyped({ seen, text: next }),
  };
}

function ReportingNote({
  assignment,
  isOneOfMore,
}: {
  assignment: Assignment;
  isOneOfMore: boolean;
}) {
  const { finish, thing } = useOperations();
  const update = useSaveAgain(
    useDueSoonMutation(api.crm.ops.updateTourManager),
    ({ tourManagerId }) => tourManagerId
  );
  const remove = useDueSoonMutation(api.crm.ops.removeTourManager);
  const { confirm } = usePortalConfirm();
  const save = useSave(assignment.name);
  const version = useSeenVersion(assignment.version);
  const report = useTyped(assignment.reportingInstructions);
  const notes = useTyped(assignment.notes);
  useReportUnsavedChanges(report.isChanged || notes.isChanged);
  // Two leaders can share a first name, and then only the whole one says who is meant.
  const first = isOneOfMore ? assignment.name : assignment.name.split(" ")[0] || assignment.name;
  const partRef = useRef<HTMLElement>(null);
  const answerInView = useAnswerInView();
  const send = async () => {
    // The note for them tells them, in the bell and by email. The office's own notes tell nobody.
    const isSaved = await save.run(async () => {
      if (report.isChanged || notes.isChanged) {
        await update({
          ...propertiesWhen(notes.isChanged, () => ({ notes: notes.text })),
          ...propertiesWhen(report.isChanged, () => ({ reportingInstructions: report.text })),
          seen: {
            ...propertiesWhen(notes.isChanged, () => ({ notes: notes.seen })),
            ...propertiesWhen(report.isChanged, () => ({ reportingInstructions: report.seen })),
          },
          tourManagerId: assignment.id,
        });
      }
    });
    if (isSaved) {
      version.lookAgain();
      report.clear();
      notes.clear();
      finish({ message: "The note is saved.", next: thing?.key });
    }
  };
  const takeOff = async () => {
    const agreed = await confirm({
      confirmLabel: `Take ${first} off`,
      message: `${assignment.name} no longer leads this group, and stops seeing it.`,
      title: `Take ${first} off this trip?`,
    });
    if (!agreed) {
      return;
    }
    const isOff = await save.run(() =>
      remove({ ...versionSent(version), tourManagerId: assignment.id })
    );
    if (isOff) {
      finish({ message: `${assignment.name} is off this trip.`, next: thing?.key });
    } else {
      version.lookAgain();
    }
  };
  const answer = (work: () => Promise<void>) => {
    if (partRef.current) {
      answerInView(partRef.current, work);
    }
  };
  return (
    <section className="mt-6" ref={partRef}>
      <SavingFields className="ops-grid min-w-0" saving={save.busy}>
        <Textarea
          fieldKey="reportingInstructions"
          help="When and where to report. They see it in their app."
          label={`Note for ${first}`}
          onChange={report.type}
          value={report.text}
        />
        <Textarea fieldKey="notes" label="Notes" onChange={notes.type} value={notes.text} />
      </SavingFields>
      <Problem>{save.problem}</Problem>
      <div className="ops-do">
        <Button disabled={save.busy} onClick={() => answer(send)} type="button" variant="outline">
          {isOneOfMore ? `Save the note for ${first}` : "Save the note"}
        </Button>
        <Button disabled={save.busy} onClick={() => answer(takeOff)} type="button" variant="danger">
          Take {first} off
        </Button>
      </div>
    </section>
  );
}

interface Choice {
  busyWith: Departure | undefined;
  manager: Manager;
}

export function TourManagerPanel({ trip }: TripPanelProps) {
  const { finish, reader, trips } = useOperations();
  const create = useDueSoonMutation(api.crm.ops.createTourManager);
  const managers = useManagers();
  const assignments = useAssignments();
  const save = useSave(`The tour manager of ${tripName(trip)}`);
  if (!(managers && assignments)) {
    return <PanelMessage busy>Seeing who is free…</PanelMessage>;
  }
  const leaders = assignments.filter(
    (one) =>
      one.jobCardId === trip.jobCardId &&
      (!one.travelBatchId || one.travelBatchId === trip.travelBatchId)
  );
  const ofThisTrip = new Set(leaders.map((one) => one.id));
  const busyWith = (manager: Manager) => {
    const own = assignments.filter((one) => isAssignedTo(one, manager));
    return trips?.find(
      (other) =>
        isOverlap(other, trip) &&
        own.some(
          (one) =>
            !ofThisTrip.has(one.id) &&
            one.jobCardId === other.jobCardId &&
            (!one.travelBatchId || one.travelBatchId === other.travelBatchId)
        )
    );
  };
  const place = trip.destination.toLowerCase();
  const knows = ({ manager }: Choice) =>
    place !== "" && manager.knows.toLowerCase().includes(place);
  const choices = managers
    .filter(({ isActive }) => isActive)
    .map((manager): Choice => ({ busyWith: busyWith(manager), manager }))
    .sort(
      (left, right) =>
        Number(Boolean(left.busyWith)) - Number(Boolean(right.busyWith)) ||
        Number(knows(right)) - Number(knows(left))
    );
  const choose = async (manager: Manager) => {
    const isSaved = await save.run(() =>
      create({
        email: manager.email,
        externalProfileId: manager.kind === "profile" ? manager.id : undefined,
        jobCardId: trip.jobCardId,
        name: manager.name,
        phone: manager.phone,
        staffId: manager.kind === "staff" ? manager.id : undefined,
        travelBatchId: trip.travelBatchId ?? undefined,
      })
    );
    if (isSaved) {
      finish({ message: `${manager.name} leads ${tripName(trip)}.` });
    }
  };
  const may = reader.canChooseTourManager;
  return (
    <PanelBody
      title={
        leaders.length > 0
          ? `${listOf(leaders.map(({ name }) => name))} ${leaders.length > 1 ? "lead" : "leads"} this trip`
          : "Who leads this trip?"
      }
      why={
        may
          ? `People who are free ${dayRange(trip.startDate, trip.endDate)} come first.`
          : "The Operations Head chooses the tour manager. You can see who is free."
      }
    >
      <Problem>{save.problem}</Problem>
      <ul className="ops-names">
        {choices.map(({ busyWith: other, manager }) => {
          const leads = leaders.some((one) => isAssignedTo(one, manager));
          let state = "Free";
          if (leads) {
            state = "Leads it";
          } else if (other) {
            state = `With ${other.clientName}, ${dayRange(other.startDate, other.endDate)}`;
          }
          return (
            <li key={manager.id}>
              <span className="min-w-0">
                <b>{manager.name}</b>
                <span className="ops-small">
                  {[
                    manager.kind === "staff" ? "Citius staff" : "Outside",
                    manager.base,
                    manager.knows && `knows ${manager.knows}`,
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </span>
              </span>
              <span className="flex items-center gap-3">
                <span className={state === "Free" ? "ops-small ops-free" : "ops-small"}>
                  {state}
                </span>
                {may && !leads ? (
                  <Button
                    aria-label={`Choose ${manager.name}`}
                    disabled={save.busy}
                    onClick={() => choose(manager)}
                    type="button"
                    variant="small"
                  >
                    Choose
                  </Button>
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>
      {choices.length === 0 ? (
        <p>Nobody leads trips yet. Add someone under Tour managers.</p>
      ) : null}
      {may
        ? leaders.map((one) => (
            <ReportingNote assignment={one} isOneOfMore={leaders.length > 1} key={one.id} />
          ))
        : null}
    </PanelBody>
  );
}
