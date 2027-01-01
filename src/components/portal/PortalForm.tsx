"use client";

import { type ComponentProps, type ReactNode, useRef } from "react";
import type { NamedProblems } from "@/lib/portal/fieldProblems";
import { PRIVATE_FORM } from "@/lib/privateForm";
import { FormChecksContext, useFieldMessage } from "./formChecksContext";
import { SavingFields } from "./SavingFields";
import { type Answer, useAnswerInView } from "./useAnswerInView";
import { type FormChecks, useFormChecks } from "./useFormChecks";

/** Gives the fields inside it their messages, and reads out how many need attention. */
export function FormChecksProvider({
  checks,
  children,
}: {
  checks: FormChecks;
  children: ReactNode;
}) {
  const { attempt, byId, found, loose } = checks;
  const open = loose.length > 0 || Object.keys(byId).length > 0;
  return (
    <FormChecksContext value={byId}>
      {/* First, so that it never adds a gap after the last field. */}
      {open ? (
        <p
          className={loose.length > 0 ? "portal-form-alert" : "sr-only"}
          key={attempt}
          role="alert"
        >
          {loose.length > 0
            ? loose.join(" ")
            : `${found} ${found === 1 ? "field needs" : "fields need"} attention.`}
        </p>
      ) : null}
      {children}
    </FormChecksContext>
  );
}

/** The message line for a control that is not one of the shared fields. */
export function FieldMessage({ fieldId, id }: { fieldId: string; id: string }) {
  const message = useFieldMessage(fieldId);
  return message ? (
    <p className="mt-1.5 text-[length:var(--portal-meta-size)] text-portal-danger" id={id}>
      {message}
    </p>
  ) : null;
}

type SubmitEvent = Parameters<NonNullable<ComponentProps<"form">["onSubmit"]>>[0];

interface PortalFormProps extends Omit<ComponentProps<"form">, "onSubmit"> {
  /** Gives back what it waits for, so that its answer is looked for no longer than that. */
  onSubmit?: (event: SubmitEvent) => Answer;
  /** Rules the fields cannot state themselves, by field name (`data-field-key`). */
  problems?: () => NamedProblems;
  /**
   * True while a save runs: all of the form waits, so nobody types what the save does not take.
   * "heldInside": the form holds its fields itself, with `SavingFields` or a disabled `<fieldset>`.
   * "typingGoesOn": what is typed meanwhile is kept and still to be saved.
   */
  saving: boolean | "heldInside" | "typingGoesOn";
}

/**
 * The form of the Staff Workspace. Saving checks every field, writes what each needs under it and
 * moves to the first; `onSubmit` runs only when nothing needs attention, and what it says went wrong
 * comes into view. The browser's own message bubbles never show. Use this in place of `<form>`.
 */
export function PortalForm({ children, onSubmit, problems, saving, ...props }: PortalFormProps) {
  const rootRef = useRef<HTMLFormElement>(null);
  const { check, checks } = useFormChecks({ problems, rootRef, values: children });
  const answerInView = useAnswerInView();
  const submit = (event: SubmitEvent) => {
    rootRef.current = event.currentTarget;
    if (check()) {
      answerInView(event.currentTarget, () => onSubmit?.(event));
    } else {
      event.preventDefault();
    }
  };
  return (
    <form {...props} {...PRIVATE_FORM} noValidate onSubmit={submit}>
      <FormChecksProvider checks={checks}>
        {saving === true || saving === false ? (
          <SavingFields saving={saving}>{children}</SavingFields>
        ) : (
          children
        )}
      </FormChecksProvider>
    </form>
  );
}
