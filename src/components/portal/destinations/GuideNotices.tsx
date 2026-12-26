// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { type RefObject, useState } from "react";
import { Button } from "@/components/ui/application-button";
import { mapMutationError } from "@/lib/portal/runMutation";
import { PartNotice } from "../travellerApp/PartNotice";
import type { GuideEditor, GuideEditorState } from "./guideEditor";
import { partName, partWords } from "./guideText";

const BUTTON = "portal-small-btn bg-white";

/** Two people wrote the same parts. Both versions stand here until this person chooses. */
function ClashNotice({
  clash: { by, parts, theirs },
  editor,
  noticeRef,
  onChosen,
  text,
}: {
  clash: NonNullable<GuideEditorState["clash"]>;
  editor: GuideEditor;
  noticeRef: RefObject<HTMLDivElement | null>;
  onChosen: () => void;
  text: GuideEditorState["text"];
}) {
  const choose = (act: () => void) => () => {
    act();
    onChosen();
  };
  return (
    <PartNotice
      actions={
        <>
          <button className={BUTTON} onClick={choose(editor.keepMine)} type="button">
            Keep mine
          </button>
          <button className={BUTTON} onClick={choose(editor.takeTheirs)} type="button">
            Use theirs
          </button>
        </>
      }
      ref={noticeRef}
      title={`${by} changed this page while you were writing`}
      urgent
    >
      <p>You both changed what is below. Yours is still in its field and is not saved.</p>
      <dl className="mt-2 grid max-h-80 gap-2.5 overflow-y-auto">
        {parts.map((part) => (
          <div className="wrap-anywhere" key={part}>
            <dt className="font-medium">{partName(text, part)}</dt>
            <dd className="whitespace-pre-line">Theirs: {partWords(theirs, part) || "empty"}</dd>
            <dd className="whitespace-pre-line">Yours: {partWords(text, part) || "empty"}</dd>
          </div>
        ))}
      </dl>
    </PartNotice>
  );
}

/** Someone removed the page while there was text here that is saved nowhere. */
export function GoneNotice({ onKeep }: { onKeep: () => Promise<void> }) {
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");
  const keep = async () => {
    setSaving(true);
    setProblem("");
    try {
      await onKeep();
    } catch (error) {
      setProblem(mapMutationError(error, "Not saved. Try again."));
    }
    setSaving(false);
  };
  return (
    <PartNotice
      actions={
        <Button
          aria-busy={saving || undefined}
          className={BUTTON}
          disabled={saving}
          onClick={keep}
          type="button"
        >
          {saving ? "Saving…" : "Keep mine as a new page"}
        </Button>
      }
      title="Someone else removed this page"
      urgent
    >
      <p>Your text is still here and is saved nowhere. The photo went with the page.</p>
      {problem ? (
        <p className="mt-1.5 text-portal-danger" role="alert">
          {problem}
        </p>
      ) : null}
    </PartNotice>
  );
}

/** What stops the page from being saved, with the way on. */
export function GuideNotices({
  editor,
  noticeRef,
  onChosen,
  state: { clash, problem, text },
}: {
  editor: GuideEditor;
  /** Where the head's button leads while a version has to be chosen. */
  noticeRef: RefObject<HTMLDivElement | null>;
  /** A choice was made and its buttons are gone: the focus needs a place. */
  onChosen: () => void;
  state: GuideEditorState;
}) {
  if (clash) {
    return (
      <ClashNotice
        clash={clash}
        editor={editor}
        noticeRef={noticeRef}
        onChosen={onChosen}
        text={text}
      />
    );
  }
  return problem ? (
    <PartNotice
      actions={
        <button className={BUTTON} onClick={() => editor.flush()} type="button">
          Save again
        </button>
      }
      title="Your last changes are not saved"
      urgent
    >
      <p>{problem}</p>
      <p>Your text is still here.</p>
    </PartNotice>
  ) : null;
}
