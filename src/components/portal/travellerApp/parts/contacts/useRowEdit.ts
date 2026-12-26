"use client";

import { type FormEvent, type RefObject, useEffect, useRef, useState } from "react";
import type { RecordSave, RecordValues } from "@/components/portal/record/recordSave";
import { useRecordEdit } from "@/components/portal/record/useRecordEdit";
import { useOffline } from "../../useOffline";

/** A field two people changed: what the other one saved, and what is typed here. */
export interface RowClash {
  mine: string;
  name: string;
  theirs: string;
}

/**
 * Editing one row of a trip's list in place, on top of `useRecordEdit`. These rows have no version
 * on the server, so the row as it was when editing began is held beside the one that arrives: a
 * field that both changed stops the save until this person chooses.
 *
 * Take the refs out of the result by name: read through one object, the React Compiler treats that
 * whole object as a ref and leaves the component alone.
 */
export function useRowEdit({
  gone = false,
  isNew = false,
  listRef,
  save,
  values,
}: {
  /** Someone else removed the row: saving adds it again, also when no text was changed. */
  gone?: boolean;
  /** The row is not there yet: an empty form is refused, not closed. */
  isNew?: boolean;
  /** Takes the focus when the row it was in is no longer there. */
  listRef: RefObject<HTMLElement | null>;
  save: RecordSave;
  values: RecordValues;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const offline = useOffline();
  const [seen, setSeen] = useState(values);
  const send: RecordSave = async (patch) =>
    offline
      ? {
          error: "You are offline. Your text is still here: save it when you are back.",
          ok: false,
        }
      : await save(patch, seen);
  const edit = useRecordEdit({
    formRef,
    save: send,
    saveUnchanged: isNew || gone,
    triggerRef,
    values,
  });
  const clashes: RowClash[] = edit.editing
    ? Object.keys(values).flatMap((name) => {
        const [mine, theirs, before] = [edit.draft[name], values[name], seen[name]];
        const both = mine !== before && theirs !== before && mine !== theirs;
        // While it saves, the row that arrives is this person's own.
        return both && !edit.saving ? [{ mine, name, theirs }] : [];
      })
    : [];
  const { editing } = edit;
  const wasEditing = useRef(false);
  useEffect(() => {
    if (wasEditing.current && !(editing || triggerRef.current?.isConnected)) {
      listRef.current?.focus();
    }
    wasEditing.current = editing;
  }, [editing, listRef]);

  /** The notice goes, and the focus with it: saving is what comes next. */
  const settle = () => {
    setSeen(values);
    formRef.current?.querySelector<HTMLElement>('[type="submit"]')?.focus();
  };
  return {
    ...edit,
    begin: () => {
      if (edit.editing) {
        formRef.current?.querySelector<HTMLElement>("input")?.focus();
        return;
      }
      // A row has its own Edit button; the one that opened an empty form is wherever it was pressed.
      if (isNew && document.activeElement instanceof HTMLButtonElement) {
        triggerRef.current = document.activeElement;
      }
      setSeen(values);
      edit.begin();
    },
    clashes,
    formRef,
    keepMine: settle,
    noticeRef,
    offline,
    submit: (event: FormEvent<HTMLFormElement>) => {
      if (clashes.length > 0 && !gone) {
        event.preventDefault();
        noticeRef.current?.focus();
        return;
      }
      edit.submit(event);
    },
    triggerRef,
    /** Theirs for the fields both changed; everything else typed here stays. */
    useTheirs: () => {
      for (const { name, theirs } of clashes) {
        edit.set(name, theirs);
      }
      settle();
    },
  };
}

export type RowEdit = Omit<ReturnType<typeof useRowEdit>, "formRef" | "noticeRef" | "triggerRef">;
