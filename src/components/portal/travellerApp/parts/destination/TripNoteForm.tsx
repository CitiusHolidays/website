// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { useRef } from "react";
import { PortalForm } from "@/components/portal/PortalForm";
import { Textarea } from "@/components/portal/PortalModalForm";
import { Button } from "@/components/ui/application-button";
import { PartNotice } from "../../PartNotice";
import { SaveText } from "../../SaveText";
import { NOTE_LIMIT, type TripNote } from "./useTripNote";

/** Save and Undo under the field, so nothing above moves when they come. */
function SaveBar({ note, onUndo }: { note: TripNote; onUndo: () => void }) {
  const { saving, state } = note;
  const trouble = state?.kind === "failed" || state?.kind === "offline";
  return (
    <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 border-brand-border border-t pt-3 starting:opacity-0 transition-opacity duration-(--portal-t-state)">
      <p
        className={`min-w-0 flex-1 basis-40 text-[length:var(--portal-meta-size)] text-brand-muted ${trouble ? "@max-lg/part:basis-full" : "@max-lg/part:hidden"}`}
      >
        {state ? <SaveText save={state} /> : null}
      </p>
      <div className="flex @max-lg/part:flex-1 gap-2 @max-lg/part:*:flex-1 *:whitespace-nowrap">
        <Button className="portal-small-btn" disabled={saving} onClick={onUndo} type="button">
          Undo
        </Button>
        <Button
          aria-busy={saving || undefined}
          className="portal-primary-btn"
          disabled={saving}
          type="submit"
        >
          {saving ? "Saving…" : "Save the note"}
        </Button>
      </div>
    </div>
  );
}

function ClashNotice({
  onKeep,
  onTake,
  theirs,
}: {
  onKeep: () => void;
  onTake: () => void;
  theirs: string;
}) {
  return (
    <div className="mb-4">
      <PartNotice
        actions={
          <>
            <button className="portal-small-btn bg-white" onClick={onKeep} type="button">
              Keep mine
            </button>
            <button className="portal-small-btn bg-white" onClick={onTake} type="button">
              Use theirs
            </button>
          </>
        }
        title="Someone else changed this note"
        urgent
      >
        <p className="wrap-anywhere whitespace-pre-line">
          {theirs ? `Theirs says: ${theirs}` : "They took the note away."}
        </p>
        <p className="mt-1">Yours is still in the field and is not saved.</p>
      </PartNotice>
    </div>
  );
}

/** What only this trip's travellers read, on the page they share with other trips. */
export function TripNoteForm({
  help,
  note,
  theirs,
}: {
  help: string;
  note: TripNote;
  /** The note the server has, for when someone else changed it. */
  theirs: string;
}) {
  const fieldRef = useRef<HTMLDivElement>(null);
  const { changed, clash, keepMine, save, saved, saving, text, type, undo } = note;
  const { length } = text.trim();
  const count = `${length} of ${NOTE_LIMIT} characters`;
  /** The button that was pressed goes, so the focus goes back to the text. */
  const toField = () => fieldRef.current?.querySelector("textarea")?.focus();
  const keep = () => {
    keepMine();
    toField();
  };
  const goBack = () => {
    undo();
    toField();
  };
  return (
    <PortalForm
      aria-label="Note for this trip"
      className="mt-6"
      onSubmit={async (event) => {
        event.preventDefault();
        if (await save()) {
          toField();
        }
      }}
      problems={() => ({
        note:
          length > NOTE_LIMIT ? `This is ${length - NOTE_LIMIT} characters too long.` : undefined,
      })}
      saving="typingGoesOn"
    >
      {clash ? <ClashNotice onKeep={keep} onTake={goBack} theirs={theirs} /> : null}
      <div ref={fieldRef}>
        <Textarea
          fieldKey="note"
          help={[count, help, saved ? "Saved" : ""].filter(Boolean).join(" · ")}
          label="Note for this trip"
          onChange={type}
          value={text}
        />
      </div>
      {(changed || saving) && !clash ? <SaveBar note={note} onUndo={goBack} /> : null}
      <p className="sr-only" role="status">
        {saved ? "The note is saved." : ""}
      </p>
    </PortalForm>
  );
}
