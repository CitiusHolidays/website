"use client";

import { type ReactNode, type RefObject, useId, useRef } from "react";
import { MultiStateButton } from "@/components/motion-ui/multi-state-button";
import { Input, Select, Textarea } from "@/components/portal/PortalModalForm";
import { UnsavedChangesProvider } from "@/components/portal/PortalUnsavedChanges";
import { SavingFields } from "@/components/portal/SavingFields";
import { Button } from "@/components/ui/application-button";
import { PRIVATE_FORM } from "@/lib/privateForm";
import type { AskedFact } from "./missingFact";
import {
  PlainContent,
  type PlainRecordSectionProps,
  RecordFacts,
  SectionFrame,
  SectionHeading,
} from "./PlainRecordSection";
import type { RecordSave, RecordValues } from "./recordSave";
import { useRecordEdit } from "./useRecordEdit";

export interface RecordFact {
  id: string;
  label: string;
  /** Null, undefined and "" show as "Not set". */
  value: ReactNode;
  /** Takes the full width, for notes and other long text. */
  wide?: boolean;
}

export interface RecordFieldSpec {
  label: string;
  maxWords?: number;
  /** The field's name in the record's form. */
  name: string;
  options?: readonly (string | { label: string; value: string })[];
  required?: boolean;
  type?: "date" | "number" | "select" | "text" | "textarea";
  /** Hides the field until the draft makes it relevant. */
  when?: (draft: RecordValues) => boolean;
}

function RecordFieldInput({
  error,
  field,
  onChange,
  value,
}: {
  error?: string;
  field: RecordFieldSpec;
  onChange: (name: string, value: string) => void;
  value: string;
}) {
  const shared = {
    error,
    fieldKey: field.name,
    formField: field.name,
    label: field.label,
    onChange,
    value,
  };
  if (field.type === "select") {
    return <Select {...shared} options={field.options ?? []} required={field.required} />;
  }
  if (field.type === "textarea") {
    return <Textarea {...shared} maxWords={field.maxWords} />;
  }
  return (
    <Input
      {...shared}
      id={undefined}
      placeholder={undefined}
      required={field.required}
      type={field.type ?? "text"}
    />
  );
}

type RecordEdit = ReturnType<typeof useRecordEdit>;

function RecordEditForm({
  columns,
  edit,
  fields,
  formRef,
  label,
}: {
  columns: 1 | 2;
  edit: RecordEdit;
  fields: readonly RecordFieldSpec[];
  formRef: RefObject<HTMLFormElement | null>;
  label: string;
}) {
  const visible = fields.filter((field) => field.when?.(edit.draft) ?? true);
  return (
    <form
      {...PRIVATE_FORM}
      aria-busy={edit.saving || undefined}
      aria-label={label}
      data-record-editing=""
      noValidate
      onSubmit={edit.submit}
      ref={formRef}
    >
      {edit.error ? (
        <p
          className="portal-form-alert mb-4 outline-none"
          data-record-error=""
          role="alert"
          tabIndex={-1}
        >
          {edit.error}
        </p>
      ) : null}
      <UnsavedChangesProvider report={edit.report}>
        <SavingFields
          className={`grid min-w-0 gap-4 ${columns === 2 ? "min-[26rem]:grid-cols-2" : ""}`}
          saving={edit.saving}
        >
          {visible.map((field) => (
            <RecordFieldInput
              error={edit.fieldErrors[field.name]}
              field={field}
              key={field.name}
              onChange={edit.set}
              value={edit.draft[field.name] ?? ""}
            />
          ))}
        </SavingFields>
      </UnsavedChangesProvider>
      <div className="mt-4 flex justify-end gap-2">
        <Button
          className="portal-quiet-btn mr-0"
          disabled={edit.saving}
          onClick={edit.cancel}
          type="button"
        >
          Cancel
        </Button>
        <MultiStateButton
          className="portal-small-btn"
          idleIcon={null}
          savedLabel="Save"
          savingLabel="Saving…"
          state={edit.saving ? "saving" : "idle"}
          type="submit"
        >
          Save
        </MultiStateButton>
      </div>
    </form>
  );
}

interface RecordSectionProps extends PlainRecordSectionProps {
  /** With `save`, makes the section editable in place. */
  edit?: {
    /** The button's words where "Edit" does not say what it does, for example "Withdraw". */
    actionLabel?: string;
    fields: readonly RecordFieldSpec[];
    save: RecordSave;
    values: RecordValues;
  };
}

/** A section that can also show, in place of its facts, their fields while editing. */
export function RecordSection({ action, children, edit, facts, help, title }: RecordSectionProps) {
  const headingId = useId();
  return (
    <SectionFrame headingId={headingId}>
      {edit ? (
        <EditableSection
          action={action}
          edit={edit}
          facts={facts ?? []}
          headingId={headingId}
          help={help}
          title={title}
        />
      ) : (
        <PlainContent
          action={action}
          facts={facts}
          headingId={headingId}
          help={help}
          title={title}
        />
      )}
      {children}
    </SectionFrame>
  );
}

function EditableSection({
  action,
  edit: { actionLabel, fields, save, values },
  facts,
  headingId,
  help,
  title,
}: {
  action?: ReactNode;
  edit: NonNullable<RecordSectionProps["edit"]>;
  facts: readonly RecordFact[];
  headingId: string;
  help?: string;
  title: string;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  // Saving an untouched form of its own action has to say what is missing, not close.
  const saveUnchanged = actionLabel !== undefined;
  const edit = useRecordEdit({ formRef, save, saveUnchanged, triggerRef, values });
  return (
    <>
      <SectionHeading
        action={
          edit.editing ? null : (
            <div className="flex shrink-0 items-center gap-1">
              {action}
              <Button
                aria-label={
                  actionLabel
                    ? `${actionLabel}: ${title.toLowerCase()}`
                    : `Edit ${title.toLowerCase()}`
                }
                className="portal-quiet-btn"
                onClick={edit.begin}
                ref={triggerRef}
                type="button"
              >
                {actionLabel ?? "Edit"}
              </Button>
            </div>
          )
        }
        headingId={headingId}
        help={help}
        title={title}
      />
      {edit.editing ? (
        <RecordEditForm
          columns={2}
          edit={edit}
          fields={fields}
          formRef={formRef}
          label={`${actionLabel ?? "Edit"} ${title}`}
        />
      ) : (
        <RecordFacts facts={facts} />
      )}
    </>
  );
}

interface RecordPromptProps {
  /** Names the button, for example "Add destination". */
  actionLabel: string;
  /** One line: what is missing and who waits for it. */
  message: string;
}

const PROMPT_CLASS =
  "flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-brand-border border-t py-3.5";

/** Asks for one missing fact in one line and takes the answer in place. */
export function RecordFieldPrompt({
  actionLabel,
  fields,
  message,
  save,
  values,
}: RecordPromptProps & {
  fields: readonly RecordFieldSpec[];
  save: RecordSave;
  values: RecordValues;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const edit = useRecordEdit({ formRef, save, triggerRef, values });
  if (edit.editing) {
    return (
      <div className="border-brand-border border-t py-4" data-testid="portal-record-prompt">
        <RecordEditForm
          columns={fields.length > 1 ? 2 : 1}
          edit={edit}
          fields={fields}
          formRef={formRef}
          label={actionLabel}
        />
      </div>
    );
  }
  return (
    <div className={PROMPT_CLASS} data-testid="portal-record-prompt">
      <RecordPromptMessage message={message} />
      <Button className="portal-small-btn" onClick={edit.begin} ref={triggerRef} type="button">
        {actionLabel}
      </Button>
    </div>
  );
}

/** The same line for a fact that is set through an existing form. */
export function RecordFormPrompt({
  actionLabel,
  message,
  onSelect,
}: RecordPromptProps & { onSelect: () => void }) {
  return (
    <div className={PROMPT_CLASS} data-testid="portal-record-prompt">
      <RecordPromptMessage message={message} />
      <Button className="portal-small-btn" onClick={onSelect} type="button">
        {actionLabel}
      </Button>
    </div>
  );
}

/** Asks for it in one line, through the record's own form. */
export function MissingFactPrompt({ asked }: { asked: AskedFact }) {
  return asked ? (
    <RecordFormPrompt
      actionLabel={asked.actionLabel}
      message={asked.message}
      onSelect={asked.onSelect}
    />
  ) : null;
}

function RecordPromptMessage({ message }: { message: string }) {
  return (
    <p className="flex min-w-0 flex-1 basis-56 items-start gap-2.5 text-brand-dark text-sm">
      <span
        aria-hidden="true"
        className="mt-1.5 size-2 shrink-0 rounded-full bg-portal-attention-mark"
      />
      {message}
    </p>
  );
}
