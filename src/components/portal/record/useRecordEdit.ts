"use client";

import { type FormEvent, type RefObject, useEffect, useEffectEvent, useRef, useState } from "react";
import {
  useReportUnsavedChanges,
  useUnsavedChangesGuard,
} from "@/components/portal/PortalUnsavedChanges";
import type { CommandValues } from "@/lib/portal/recordChanges";
import { startFromSaved } from "@/lib/portal/recordChanges";
import { useReportRecordBusy } from "./recordDrawerContext";
import type { RecordSave, RecordValues } from "./recordSave";

interface RecordEditState {
  draft: RecordValues;
  error: string;
  fieldErrors: Record<string, string>;
  saving: boolean;
  start: RecordValues;
  /** What the record holds by now, as a refused save said. */
  told: CommandValues;
}

function withoutError(fieldErrors: Record<string, string>, name: string) {
  return Object.fromEntries(Object.entries(fieldErrors).filter(([field]) => field !== name));
}

/**
 * Editing one field or one section in place. What was typed stays until it is saved or given up on
 * purpose: a failed save keeps it, and leaving asks first.
 */
export function useRecordEdit({
  formRef,
  save,
  saveUnchanged = false,
  triggerRef,
  values,
}: {
  formRef: RefObject<HTMLFormElement | null>;
  save: RecordSave;
  /** Submitting saves with nothing changed too, for a row that is not on the server. `save` then gets {}. */
  saveUnchanged?: boolean;
  /** The button that starts editing. It gets focus back. */
  triggerRef: RefObject<HTMLButtonElement | null>;
  values: RecordValues;
}) {
  const [edit, setEdit] = useState<RecordEditState | null>(null);
  const returnFocusRef = useRef(false);
  const saving = edit?.saving ?? false;
  const changed = edit
    ? Object.keys(edit.draft).filter((name) => edit.draft[name] !== edit.start[name])
    : [];
  /** Dates still being typed, by the field that says so: they are not in the draft yet. */
  const [typing, setTyping] = useState<readonly string[]>([]);
  const [report] = useState(
    () => (field: string, typed: boolean) =>
      setTyping((all) => [...all.filter((other) => other !== field), ...(typed ? [field] : [])])
  );
  const unsaved = changed.length > 0 || typing.length > 0;

  const stop = () => {
    returnFocusRef.current = true;
    setEdit(null);
  };
  const { requestClose } = useUnsavedChangesGuard({ close: stop, popupRef: formRef, unsaved });
  useReportUnsavedChanges(unsaved);
  useReportRecordBusy(saving);

  const editing = edit !== null;
  useEffect(() => {
    if (editing) {
      formRef.current?.querySelector<HTMLElement>("input, textarea, button")?.focus();
    } else if (returnFocusRef.current) {
      returnFocusRef.current = false;
      triggerRef.current?.focus();
    }
  }, [editing, triggerRef, formRef]);

  const cancel = () => {
    if (!saving) {
      requestClose();
    }
  };
  const handleEscape = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === "Escape" && !event.defaultPrevented) {
      event.preventDefault();
      event.stopPropagation();
      cancel();
    }
  });
  useEffect(() => {
    const form = editing ? formRef.current : null;
    const listener = (event: KeyboardEvent) => handleEscape(event);
    form?.addEventListener("keydown", listener);
    return () => form?.removeEventListener("keydown", listener);
  }, [editing, formRef]);

  const problem = JSON.stringify([edit?.error, edit?.fieldErrors]);
  useEffect(() => {
    if (problem) {
      formRef.current
        ?.querySelector<HTMLElement>('[aria-invalid="true"], [data-record-error]')
        ?.focus();
    }
  }, [formRef, problem]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!edit || saving) {
      return;
    }
    // A date that cannot be read is not in the draft: saving would drop it without a word.
    const unread = formRef.current?.querySelector<HTMLElement>("[data-invalid-message]");
    if (unread) {
      unread.focus();
      return;
    }
    if (!(unsaved || saveUnchanged)) {
      stop();
      return;
    }
    setEdit({ ...edit, error: "", fieldErrors: {}, saving: true });
    const result = await save(
      Object.fromEntries(changed.map((name) => [name, edit.draft[name]])),
      edit.start,
      edit.told
    );
    if (result.ok) {
      stop();
      return;
    }
    const { error = "", fieldErrors = {}, now = {}, told } = result;
    // The whole form is checked, so the problem may be in a field that is not open here.
    const elsewhere = Object.keys(fieldErrors).find((name) => !(name in edit.draft));
    // Someone else saved another value meanwhile: only fields that are open here can take it.
    const saved = Object.fromEntries(Object.entries(now).filter(([name]) => name in edit.start));
    const from = startFromSaved(edit.draft, edit.start, saved);
    setEdit({
      draft: from.draft,
      error: error || (elsewhere ? fieldErrors[elsewhere] : ""),
      fieldErrors,
      saving: false,
      start: from.opened,
      told: told ?? edit.told,
    });
  };

  return {
    begin: () =>
      setEdit({
        draft: values,
        error: "",
        fieldErrors: {},
        saving: false,
        start: values,
        told: {},
      }),
    cancel,
    draft: edit?.draft ?? values,
    editing,
    error: edit?.error ?? "",
    fieldErrors: edit?.fieldErrors ?? {},
    /** For the `UnsavedChangesProvider` around the form's fields. */
    report,
    saving,
    set: (name: string, value: string) =>
      setEdit((current) => {
        if (!current || current.saving) {
          return current;
        }
        return {
          ...current,
          draft: { ...current.draft, [name]: value },
          fieldErrors: withoutError(current.fieldErrors, name),
        };
      }),
    submit,
  };
}
