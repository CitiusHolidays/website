// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import type { RefObject } from "react";
import { MultiStateButton } from "@/components/motion-ui/multi-state-button";
import { PortalForm } from "@/components/portal/PortalForm";
import { Input, Select, Textarea } from "@/components/portal/PortalModalForm";
import { UnsavedChangesProvider } from "@/components/portal/PortalUnsavedChanges";
import type { RecordValues } from "@/components/portal/record/recordSave";
import { SavingFields } from "@/components/portal/SavingFields";
import { Button } from "@/components/ui/application-button";
import { formatDisplayDate } from "@/lib/formatDate";
import type { NamedProblems } from "@/lib/portal/fieldProblems";
import { PartNotice } from "../../PartNotice";
import type { RowClash, RowEdit } from "./useRowEdit";

export interface RowField {
  help?: string;
  label: string;
  name: string;
  options?: readonly { label: string; value: string }[];
  required?: boolean;
  type?: "date" | "tel" | "textarea";
}

function RowFieldInput({ edit, field }: { edit: RowEdit; field: RowField }) {
  const { help, label, name, options, required, type } = field;
  const shared = {
    error: edit.fieldErrors[name],
    fieldKey: name,
    formField: name,
    help,
    label,
    onChange: edit.set,
    required,
    value: edit.draft[name] ?? "",
  };
  if (options) {
    return <Select {...shared} options={options} />;
  }
  if (type === "textarea") {
    return <Textarea {...shared} rows={3} />;
  }
  // These are other people's names and numbers: the browser's own suggestions would be this person's.
  return <Input {...shared} autoComplete="off" type={type ?? "text"} />;
}

/** The value of a field as its input shows it. */
function shown(field: RowField | undefined, value: string) {
  if (!value) {
    return "empty";
  }
  if (field?.type === "date") {
    return formatDisplayDate(value);
  }
  return `“${field?.options?.find((option) => option.value === value)?.label ?? value}”`;
}

/** Two people changed the same field. Nothing is saved over the other's words without being asked. */
function ClashNotice({
  clashes,
  edit,
  fields,
  noticeRef,
}: {
  clashes: readonly RowClash[];
  edit: RowEdit;
  fields: readonly RowField[];
  noticeRef: RefObject<HTMLDivElement | null>;
}) {
  return (
    <div className="mb-4 outline-none" ref={noticeRef} tabIndex={-1}>
      <PartNotice
        actions={
          <>
            <button className="portal-small-btn bg-white" onClick={edit.keepMine} type="button">
              Keep mine
            </button>
            <button className="portal-small-btn bg-white" onClick={edit.useTheirs} type="button">
              Use theirs
            </button>
          </>
        }
        title="Someone else changed this while you were writing"
        urgent
      >
        <ul className="space-y-1 break-words">
          {clashes.map(({ mine, name, theirs }) => {
            const field = fields.find((one) => one.name === name);
            return (
              <li key={name}>
                {field?.label}: theirs is {shown(field, theirs)}, yours is {shown(field, mine)}.
              </li>
            );
          })}
        </ul>
      </PartNotice>
    </div>
  );
}

/** One row of a list as a form, in the row's own place. */
export function RowForm({
  edit,
  fields,
  formRef,
  goneTitle,
  label,
  noticeRef,
  problems,
  saveLabel = "Save",
}: {
  edit: RowEdit;
  fields: readonly RowField[];
  formRef: RefObject<HTMLFormElement | null>;
  /** Someone else removed the row. Saving then adds it again. */
  goneTitle?: string;
  label: string;
  /** Takes the focus when a save is stopped by someone else's change. */
  noticeRef: RefObject<HTMLDivElement | null>;
  /** What the fields still need before this can be saved, by field name. */
  problems: (values: RecordValues) => NamedProblems;
  saveLabel?: string;
}) {
  const { clashes, error, offline, saving } = edit;
  const submitLabel = goneTitle ? "Add it again" : saveLabel;
  return (
    <PortalForm
      aria-busy={saving || undefined}
      aria-label={label}
      className="py-4"
      onSubmit={edit.submit}
      problems={() => problems(edit.draft)}
      ref={formRef}
      saving="heldInside"
    >
      {clashes.length > 0 && !goneTitle ? (
        <ClashNotice clashes={clashes} edit={edit} fields={fields} noticeRef={noticeRef} />
      ) : null}
      {error ? (
        <p
          className="portal-form-alert mb-4 outline-none"
          data-record-error=""
          role="alert"
          tabIndex={-1}
        >
          {error}
        </p>
      ) : null}
      <UnsavedChangesProvider report={edit.report}>
        <SavingFields
          className="grid min-w-0 @[28rem]/part:grid-cols-2 grid-cols-1 gap-4"
          saving={saving}
        >
          {fields.map((field) => (
            <RowFieldInput edit={edit} field={field} key={field.name} />
          ))}
        </SavingFields>
      </UnsavedChangesProvider>
      {/* Beside the button it changes: at the top of a long form nobody would see it. */}
      {goneTitle ? (
        <div className="mt-4">
          <PartNotice title={goneTitle} urgent>
            Your text is still here. Add it again, or cancel to let it go.
          </PartNotice>
        </div>
      ) : null}
      <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
        {saving && offline ? (
          <p
            className="mr-auto text-[length:var(--portal-meta-size)] text-portal-attention"
            role="status"
          >
            You went offline. This is saved as soon as you are back.
          </p>
        ) : null}
        <Button
          className="portal-quiet-btn mr-0"
          disabled={saving}
          onClick={edit.cancel}
          type="button"
        >
          Cancel
        </Button>
        <MultiStateButton
          className="portal-primary-btn"
          idleIcon={null}
          savedLabel={submitLabel}
          savingLabel="Saving…"
          state={saving ? "saving" : "idle"}
          type="submit"
        >
          {submitLabel}
        </MultiStateButton>
      </div>
    </PortalForm>
  );
}
