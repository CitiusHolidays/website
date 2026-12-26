"use client";

import { cloneElement, type FocusEvent, type ReactElement, type ReactNode, useId } from "react";
import { useFieldMessage } from "@/components/portal/formChecksContext";
import { FieldMessage } from "@/components/portal/PortalForm";
import { Select } from "@/components/portal/PortalModalForm";
import { Checkbox } from "@/components/ui/application-checkbox";
import { inputVariants, textareaVariants } from "@/components/ui/application-field-variants";
import { ReportSection } from "./ReportLayout";

export const reportFieldClass = `${inputVariants({ surface: "staff" })} portal-field`;

interface FieldControlProps {
  "aria-describedby"?: string;
  "aria-invalid"?: true;
  "data-field-label"?: string;
  id?: string;
}

export function Field({
  label,
  children,
}: {
  label: string;
  children: ReactElement<FieldControlProps>;
}) {
  const id = useId();
  const message = useFieldMessage(id);
  return (
    <div className="min-w-0">
      <label className="mb-1.5 block font-medium text-brand-dark text-sm" htmlFor={id}>
        {label}
      </label>
      {cloneElement(children, {
        "aria-describedby": message ? `${id}-message` : undefined,
        "aria-invalid": message ? true : undefined,
        "data-field-label": label,
        id,
      })}
      <FieldMessage fieldId={id} id={`${id}-message`} />
    </div>
  );
}

/** One numbered part of the report, with a line of help under its heading. */
export function Section({
  children,
  help,
  number,
}: {
  children: ReactNode;
  help?: string;
  number: number;
}) {
  return (
    <ReportSection help={help} number={number}>
      <div className="grid gap-5">{children}</div>
    </ReportSection>
  );
}

type ChoiceOption = string | { label: string; value: string };

export function Choices({
  fieldKey,
  label,
  options,
  placeholder = "Choose...",
  value,
  onChange,
}: {
  /** Names the question for `reportFieldProblems`. */
  fieldKey?: string;
  label: string;
  options: readonly ChoiceOption[];
  placeholder?: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <Select
      fieldKey={fieldKey}
      label={label}
      onChange={onChange}
      options={[{ label: placeholder, value: "" }, ...options]}
      value={value}
    />
  );
}

/** A browser only brings the caret of a long text field into view; this brings the whole box. */
function showWholeField({ currentTarget }: FocusEvent<HTMLTextAreaElement>) {
  requestAnimationFrame(() => currentTarget.scrollIntoView?.({ block: "nearest" }));
}

export function Comment({
  label,
  value,
  onChange,
  required = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
}) {
  return (
    <Field label={label}>
      <textarea
        className={`${textareaVariants({ surface: "staff" })} portal-field`}
        maxLength={4000}
        onChange={(event) => onChange(event.target.value)}
        onFocus={showWholeField}
        required={required}
        rows={3}
        value={value}
      />
    </Field>
  );
}

export function CheckList({
  label,
  options,
  selected,
  onChange,
}: {
  label: string;
  options: readonly string[];
  selected: string[];
  onChange: (value: string[]) => void;
}) {
  const selectedOptions = new Set(selected);
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1.5 font-medium text-brand-dark text-sm">{label}</legend>
      <div className="grid">
        {options.map((option) => (
          <Checkbox
            aria-label={option}
            checked={selectedOptions.has(option)}
            className="portal-form-option"
            key={option}
            onCheckedChange={(checked) =>
              onChange(
                checked ? [...selected, option] : selected.filter((value) => value !== option)
              )
            }
          >
            {option}
          </Checkbox>
        ))}
      </div>
    </fieldset>
  );
}
