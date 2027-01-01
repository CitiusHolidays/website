"use client";

import { api } from "@convex/_generated/api";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { Upload } from "lucide-react";
import { type ChangeEvent, type DragEvent, useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/application-button";
import { Select } from "@/components/ui/application-select";
import {
  addDays,
  type Departure,
  dayRange,
  fullDay,
  groupName,
  plural,
  type TripNeed,
  tripName,
  tripSteps,
  tripThing,
  whoAddsPassports,
} from "@/lib/portal/tripNeeds";
import { PICTURE_TYPES } from "../../workspace/operations/sendPassportPicture";
import { useOperations } from "../operationsContext";
import { useTripGroups, useTripPeople } from "../useTrip";
import type { UnsentFile } from "../useTripDrops";
import { PassportWall } from "./PassportWall";
import { PanelBody, Problem, type TripPanelProps, useSave } from "./panelParts";

const DAYS_KEPT = 90;
const FILES_SHOWN = 100;
const MOST_FILES = 500;

const folderWords = (trip: Departure) =>
  `They are kept in Google Drive, in the folder ${trip.jobCode} ${trip.clientName}. Files put there are picked up too.`;

function GroupChoice({
  groups,
  onChange,
  value,
}: {
  groups: readonly Departure[];
  onChange: (value: string) => void;
  value: string;
}) {
  const id = useId();
  return (
    <label className="ops-field" htmlFor={id}>
      These passports are for
      <Select
        className="portal-input min-h-11 w-full"
        id={id}
        onValueChange={onChange}
        options={groups.map((group) => ({
          label: `${groupName(group) || "People without a group"}, ${dayRange(group.startDate, group.endDate)}`,
          value: group.travelBatchId ?? "",
        }))}
        value={value}
      />
    </label>
  );
}

/**
 * The clean up runs every night, also over a trip that ended long ago. Its dates may be wrong, and then
 * what is added now would be deleted, so it is said before anything is dropped.
 */
function TooOldToKeep({ group, isOneGroup }: { group: Departure; isOneGroup: boolean }) {
  const { open, today } = useOperations();
  const end = group.endDate ?? group.startDate;
  if (!end || addDays(end, DAYS_KEPT) > today) {
    return null;
  }
  return (
    <p className="ops-doubt">
      This trip ended on {fullDay(end)}. Passports are deleted {DAYS_KEPT} days after a trip, so
      what you add now is deleted after 14 days.{" "}
      {group.canSetDates ? (
        <Button
          className="ops-link"
          onClick={() => open(tripThing(isOneGroup ? "dates" : "details", group))}
          type="button"
        >
          Change the dates
        </Button>
      ) : null}
    </p>
  );
}

/** Takes everything at once: phone photos, scans and PDFs. */
export function PassportDrop({ big = false, trip }: { big?: boolean; trip: Departure }) {
  const { drops, passportsOff } = useOperations();
  const groups = useTripGroups(trip.jobCardId) ?? [];
  const [group, setGroup] = useState<string>(trip.travelBatchId ?? "");
  const [problem, setProblem] = useState("");
  const [isOver, setIsOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  if (passportsOff) {
    return big ? (
      <PanelBody title="Passports cannot be added yet" why={passportsOff} />
    ) : (
      <p className="ops-why mt-6">{passportsOff}</p>
    );
  }
  const add = (list: FileList | null) => {
    const files = Array.from(list ?? []);
    if (files.length > MOST_FILES) {
      setProblem(`Add up to ${MOST_FILES} files at a time.`);
      return;
    }
    setProblem("");
    if (files.length > 0) {
      drops.add(trip, files, group);
    }
  };
  const take = (event: ChangeEvent<HTMLInputElement>) => {
    add(event.target.files);
    event.target.value = "";
  };
  const drop = (event: DragEvent) => {
    event.preventDefault();
    setIsOver(false);
    add(event.dataTransfer.files);
  };
  const over = (event: DragEvent) => {
    event.preventDefault();
    setIsOver(true);
  };
  return (
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: Dropping is a second way in; the button inside does the same by keyboard.
    <section
      aria-label="Add passports"
      className="ops-drop"
      data-big={big || undefined}
      data-over={isOver || undefined}
      onDragLeave={() => setIsOver(false)}
      onDragOver={over}
      onDrop={drop}
    >
      {big ? (
        <>
          <h2>Drop all the passports here</h2>
          <p>
            Phone photos, scans and PDFs, all at once. Names, numbers and dates are read for you.
            Fill the picture with the passport page, right way up.
          </p>
        </>
      ) : (
        <p>Drop more passports here. {folderWords(trip)}</p>
      )}
      <TooOldToKeep
        group={groups.find(({ travelBatchId }) => (travelBatchId ?? "") === group) ?? trip}
        isOneGroup={groups.length < 2 && !trip.travelBatchId}
      />
      {groups.length > 1 ? <GroupChoice groups={groups} onChange={setGroup} value={group} /> : null}
      <input
        accept={PICTURE_TYPES}
        aria-label="Passport files"
        className="sr-only"
        multiple
        onChange={take}
        ref={inputRef}
        tabIndex={-1}
        type="file"
      />
      <Button
        onClick={() => inputRef.current?.click()}
        type="button"
        variant={big ? "primary" : "outline"}
      >
        <Upload aria-hidden="true" size={16} /> Choose files
      </Button>
      {big ? <p className="ops-small">{folderWords(trip)}</p> : null}
      <Problem>{problem}</Problem>
    </section>
  );
}

/** Files in a folder inside the trip's folder are not read, so somebody has to move them. */
function FilesInside({ trip }: { trip: Departure }) {
  const progress = useQuery(api.crm.tripPassports.getProgress, { jobCardId: trip.jobCardId });
  const count = progress?.filesInside ?? 0;
  return count > 0 ? (
    <p className="ops-doubt">
      {plural(count, "file is", "files are")} in a folder inside this one, move{" "}
      {count === 1 ? "it" : "them"} up.
    </p>
  ) : null;
}

export function ReadingLine({ trip }: { trip: Departure }) {
  const { drops } = useOperations();
  const drop = drops.of(trip);
  const isSending = Boolean(drop && drop.total > 0);
  const progress = useQuery(api.crm.tripPassports.getProgress, { jobCardId: trip.jobCardId });
  const reading = progress?.processing ?? 0;
  if (!(isSending || reading > 0)) {
    return null;
  }
  const [done, total] =
    isSending && drop
      ? [drop.sent, drop.total]
      : [(progress?.dropped ?? 0) - reading, progress?.dropped ?? 0];
  return (
    <div className="ops-reading">
      <p role="status">
        {isSending
          ? `Sending ${done} of ${total}. Keep this window open until they are sent.`
          : `Reading ${done} of ${total}. You can leave this page.`}
      </p>
      <progress max={total} value={done}>
        {done} of {total}
      </progress>
    </div>
  );
}

/** Files that did not get in, by their names, until they are added again or taken off. */
export function UnsentFiles({ trip }: { trip: Departure }) {
  const { drops } = useOperations();
  const unsent = drops.of(trip)?.unsent ?? [];
  const lost = drops.lost(trip);
  const count = unsent.length + lost.length;
  if (count === 0) {
    return null;
  }
  const closeAll = () => {
    for (const { id } of [...unsent, ...lost]) {
      drops.remove(trip, id);
    }
  };
  const again = (file: UnsentFile) => {
    drops.remove(trip, file.id);
    drops.add(trip, [file.file], trip.travelBatchId ?? "");
  };
  return (
    <section className="ops-failed">
      <h4>{plural(count, "file")} did not get in</h4>
      <p className="ops-why">
        The others are in. A file that is added twice is taken once.{" "}
        <Button className="ops-link" onClick={closeAll} type="button">
          Close this note
        </Button>
      </p>
      <ul className="ops-names">
        {lost.map(({ id, name, why }) => (
          <li key={id}>
            <span className="min-w-0">
              <b className="break-words">{name}</b>
              <span className="ops-small">{why}</span>
            </span>
            <Button
              aria-label={`Remove ${name}`}
              onClick={() => drops.remove(trip, id)}
              type="button"
              variant="small"
            >
              Remove
            </Button>
          </li>
        ))}
        {unsent.map((file) => (
          <li key={file.id}>
            <span className="min-w-0">
              <b className="break-words">{file.file.name}</b>
              <span className="ops-small">{file.why}</span>
            </span>
            <span className="flex gap-2">
              {file.canRetry ? (
                <Button
                  aria-label={`Try again, ${file.file.name}`}
                  onClick={() => again(file)}
                  type="button"
                  variant="small"
                >
                  Try again
                </Button>
              ) : null}
              <Button
                aria-label={`Remove ${file.file.name}`}
                onClick={() => drops.remove(trip, file.id)}
                type="button"
                variant="small"
              >
                Remove
              </Button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The server hands out a hundred at a time, so a number is said only when these are all. */
function lookWords(count: number, hasMore = false) {
  if (hasMore) {
    return "Look at them";
  }
  return count > 1 ? `Look at the ${count}` : "Look at it";
}

type TripFile = FunctionReturnType<typeof api.crm.tripPassports.listFiles>["page"][number];

/** What was taken off as not a passport, while it can still be taken back. The server says how long. */
function TakenOffFiles({ files, trip }: { files: readonly TripFile[]; trip: Departure }) {
  const { open } = useOperations();
  const undo = useMutation(api.crm.tripPassports.undo);
  const save = useSave(`A passport file of ${tripName(trip)}`);
  if (files.length === 0) {
    return <Problem>{save.problem}</Problem>;
  }
  const takeBack = async ({ id, revision }: TripFile) => {
    if (await save.run(() => undo({ fileId: id, revision }), "It was not undone.")) {
      open(tripThing("doubt", trip, id));
    }
  };
  return (
    <section className="ops-failed">
      <h4>{plural(files.length, "file")} taken off as not a passport</h4>
      <p className="ops-why">
        You can take each back for ten minutes. Then its picture is deleted.
      </p>
      <Problem>{save.problem}</Problem>
      <ul className="ops-names">
        {files.map((file, index) => (
          <li key={file.id}>
            <b>File {index + 1}</b>
            <Button
              aria-label={`Undo, file ${index + 1}`}
              disabled={save.busy}
              onClick={() => takeBack(file)}
              type="button"
              variant="small"
            >
              Undo
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Files that arrived and are no passport on the trip: taken off a moment ago, or not read. */
function OtherFiles({ trip }: { trip: Departure }) {
  const files = usePaginatedQuery(
    api.crm.tripPassports.listFiles,
    { jobCardId: trip.jobCardId },
    { initialNumItems: FILES_SHOWN }
  );
  const { loadMore, status: loading } = files;
  useEffect(() => {
    if (loading === "CanLoadMore") {
      loadMore(FILES_SHOWN);
    }
  }, [loadMore, loading]);
  if (loading !== "Exhausted") {
    return null;
  }
  return (
    <>
      <TakenOffFiles files={files.results.filter(({ canTakeBack }) => canTakeBack)} trip={trip} />
      <FailedFiles files={files.results.filter(({ status }) => status === "failed")} trip={trip} />
    </>
  );
}

function FailedFiles({ files: failed, trip }: { files: readonly TripFile[]; trip: Departure }) {
  const { open } = useOperations();
  const tryAgain = useMutation(api.crm.tripPassports.tryAgain);
  const remove = useMutation(api.crm.tripPassports.markNotPassport);
  const save = useSave(`A passport file of ${tripName(trip)}`);
  if (failed.length === 0) {
    return null;
  }
  return (
    <section className="ops-failed">
      <h4>{plural(failed.length, "file")} could not be read</h4>
      <Problem>{save.problem}</Problem>
      <ul className="ops-names">
        {failed.map((file, index) => (
          <li key={file.id}>
            <span className="min-w-0">
              <b>File {index + 1}</b>
              <span className="ops-small">{file.failure?.words}</span>
            </span>
            <span className="flex flex-wrap gap-2">
              <Button
                aria-label={`Open file ${index + 1}`}
                onClick={() => open(tripThing("doubt", trip, file.id))}
                type="button"
                variant="small"
              >
                Open
              </Button>
              <Button
                aria-label={`Try again, file ${index + 1}`}
                disabled={save.busy}
                onClick={() => save.run(() => tryAgain({ fileId: file.id }))}
                type="button"
                variant="small"
              >
                Try again
              </Button>
              <Button
                aria-label={`Remove file ${index + 1}`}
                disabled={save.busy}
                onClick={() => save.run(() => remove({ fileId: file.id, revision: file.revision }))}
                type="button"
                variant="small"
              >
                Remove
              </Button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Nothing has come in yet and nothing went wrong: the panel is the place to drop the passports. */
const isWaitingForAll = (step: TripNeed | undefined) =>
  step?.mark !== "move" && step?.text !== "" && !step?.text.includes("did not get");

/** An old link to the passports of a trip, opened by somebody who works on its people only. */
export function PassportsElsewhere({ trip }: TripPanelProps) {
  return <PanelBody title="Passports" why={whoAddsPassports(trip)} />;
}

export function PassportsPanel({ trip }: TripPanelProps) {
  const { drops, open, reader } = useOperations();
  const waiting = useQuery(api.crm.tripPassports.listWaiting, { jobCardId: trip.jobCardId });
  const { people } = useTripPeople(trip.jobCardId, trip.travelBatchId);
  const step = tripSteps(trip, reader).find(({ kind }) => kind === "passports");
  const doubts = waiting?.passports ?? [];
  const [first] = doubts;
  const drop = drops.of(trip);
  const isAllIn = (drop?.unsent.length ?? 0) + drops.lost(trip).length === 0;
  const isSending = Boolean(drop?.total);
  const hasNone = trip.travellers === 0 && doubts.length === 0 && isAllIn;
  if (hasNone && !isSending && isWaitingForAll(step)) {
    return (
      <div className="ops-panel-body">
        <PassportDrop big trip={trip} />
        <FilesInside trip={trip} />
      </div>
    );
  }
  const end = trip.endDate ?? trip.startDate;
  return (
    <PanelBody
      title={step?.text ?? "Passports"}
      why={
        step?.mark === "done" && end
          ? `Kept in Google Drive until ${fullDay(addDays(end, DAYS_KEPT))}, then deleted.`
          : undefined
      }
    >
      <ReadingLine trip={trip} />
      {first ? (
        <Button
          onClick={() => open(tripThing("doubt", trip, first.id))}
          type="button"
          variant="primary"
        >
          {lookWords(doubts.length, waiting?.hasMore)}
        </Button>
      ) : null}
      <PassportWall doubts={doubts} people={people} trip={trip} />
      <UnsentFiles trip={trip} />
      <OtherFiles trip={trip} />
      <FilesInside trip={trip} />
      {isSending ? null : <PassportDrop trip={trip} />}
    </PanelBody>
  );
}
