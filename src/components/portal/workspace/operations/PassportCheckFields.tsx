"use client";

import { type ChangeEvent, type ComponentProps, useRef } from "react";
import { FormFact, FormNote, Input, Select } from "@/components/portal/PortalModalForm";
import { formatDisplayDateTime } from "@/lib/formatDate";
import {
  correctionReasonLabel,
  dateAsTyped,
  fieldLines,
  fieldsToLookAt,
  fieldText,
  fieldWarnings,
  hasSeveralPassports,
  isExpired,
  PASSPORT_FIELDS,
  type PassportCheck,
  type PassportDraft,
  type PassportFieldName,
  passportFieldId,
  SEX_OPTIONS,
} from "./passportCheckPresentation";

/** Where the check stands: who decided last, and what they decided. */
function LastDecision({ details }: { details: PassportCheck }) {
  const { checkedAt, checkedByName, reason, status } = details;
  if (status === "pending") {
    return <FormNote>Not checked yet.</FormNote>;
  }
  const by = checkedByName ? ` by ${checkedByName}` : "";
  const when = checkedAt === null ? "" : ` on ${formatDisplayDateTime(checkedAt)}`;
  return status === "verified" ? (
    <FormNote tone="success">
      Marked verified{by}
      {when}.
    </FormNote>
  ) : (
    <p className="col-span-full rounded-md bg-portal-attention-soft px-3 py-2 text-portal-attention text-sm">
      Needs a correction: {correctionReasonLabel(reason) || "no reason was recorded"}. Marked{by}
      {when}.
    </p>
  );
}

function CheckNotices({
  details,
  hasPicture,
  isBeingRead = false,
}: Pick<PassportCheckFieldsProps, "details" | "hasPicture" | "isBeingRead">) {
  const { detailsUnreadable, duplicateTraveller, fields, warnings } = details;
  const empty = !Object.values(fields).some(Boolean);
  const several = hasSeveralPassports(warnings);
  return (
    <>
      <LastDecision details={details} />
      {detailsUnreadable ? (
        <FormNote tone="danger">
          The details saved for this traveller cannot be read any more.{" "}
          {hasPicture
            ? "Type them again from the scan."
            : "Upload the passport, or type them from the passport itself."}{" "}
          Your decision replaces what was saved.
        </FormNote>
      ) : null}
      {duplicateTraveller ? (
        <FormNote tone="danger">
          {duplicateTraveller.fullName} on this Job Card has the same passport number. One of the
          two must be corrected before this one can be verified.
        </FormNote>
      ) : null}
      {several ? (
        <FormNote tone="danger">
          There is more than one passport on this scan, so no details were read. Type the details of{" "}
          {details.fullName} only.
        </FormNote>
      ) : null}
      {empty && !(detailsUnreadable || several || isBeingRead) ? (
        <FormNote>
          {hasPicture ? "No details are saved for this scan yet." : "No details are saved yet."}{" "}
          Type them as the passport prints them.
        </FormNote>
      ) : null}
    </>
  );
}

/** The name the traveller is booked under, which the passport has to match. */
function TravellerName({ details }: { details: PassportCheck }) {
  const { fullName, givenNames, surname } = details;
  return (
    <div className="col-span-full grid gap-x-4 gap-y-3 sm:grid-cols-3">
      <FormFact detail="" label="Traveller" value={fullName} />
      <FormFact detail="" label="Surname" value={surname || "Not recorded"} />
      <FormFact detail="" label="Given names" value={givenNames || "Not recorded"} />
    </div>
  );
}

function sexOptions(saved: string) {
  return SEX_OPTIONS.some(({ value }) => value === saved)
    ? SEX_OPTIONS
    : [...SEX_OPTIONS, { label: `Saved as “${saved}”`, value: saved }];
}

/** The date field of the workspace, for dates that need all four digits of their year. */
function FullDateInput({
  onChange,
  ...field
}: ComponentProps<typeof Input> & { onChange: (value: string) => void }) {
  const typedRef = useRef("");
  const noteTyped = ({ target }: ChangeEvent<HTMLInputElement>) => {
    // A day from the calendar always has its full year.
    typedRef.current = target.type === "date" ? "" : target.value;
  };
  return (
    <div onChangeCapture={noteTyped}>
      <Input
        {...field}
        onChange={(value: string) => onChange(dateAsTyped(typedRef.current, value))}
        type="date"
      />
    </div>
  );
}

interface PassportCheckFieldsProps {
  details: PassportCheck;
  draft: PassportDraft;
  earlier?: Partial<PassportDraft>;
  formId: string;
  /** False while there is nothing to compare with yet. */
  hasPicture: boolean;
  /** A picture uploaded here is being read, or was: the window says so itself. */
  isBeingRead?: boolean;
  onChange: (name: PassportFieldName, value: string) => void;
  /** Every field a verified passport needs has to be there. A correction may lack some. */
  verifying: boolean;
}

interface PassportFieldInputsProps
  extends Pick<PassportCheckFieldsProps, "draft" | "earlier" | "formId" | "onChange"> {
  /** Fields that speak against the traveller this passport may belong to. */
  differing?: readonly PassportFieldName[];
  required: boolean;
  warnings: PassportCheck["warnings"];
}

/** Every field of a passport to type in, a doubtful one marked. */
export function PassportFieldInputs({
  differing = [],
  draft,
  earlier,
  formId,
  onChange,
  required: allRequired,
  warnings,
}: PassportFieldInputsProps) {
  return PASSPORT_FIELDS.map((field) => {
    const { kind, label, name, required } = field;
    const doubtful = fieldWarnings(name, warnings).length > 0 || differing.includes(name);
    const shared = {
      fieldKey: name,
      help: fieldLines(field, { draft, earlier, warnings }).join(" "),
      id: passportFieldId(formId, name),
      label,
      onChange: (value: string) => onChange(name, value),
      required: allRequired && required,
      value: draft[name],
    };
    return (
      <div
        className={
          doubtful
            ? "-m-2 min-w-0 rounded-md bg-portal-attention-soft p-2 ring-1 ring-portal-attention-line"
            : "min-w-0"
        }
        data-doubtful={doubtful || undefined}
        key={name}
      >
        {kind === "sex" ? <Select {...shared} options={sexOptions(draft[name])} /> : null}
        {kind === "date" ? <FullDateInput {...shared} /> : null}
        {kind === "text" ? <Input {...shared} {...PLAIN_TEXT} /> : null}
      </div>
    );
  });
}

/** The passport's fields, each with what to compare under it. */
export function PassportCheckFields({
  details,
  draft,
  earlier,
  formId,
  hasPicture,
  isBeingRead,
  onChange,
  verifying,
}: PassportCheckFieldsProps) {
  const { warnings } = details;
  const flagged = fieldsToLookAt(draft, warnings);
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <CheckNotices details={details} hasPicture={hasPicture} isBeingRead={isBeingRead} />
      <TravellerName details={details} />
      {flagged.length > 0 ? (
        <p className="col-span-full font-medium text-brand-dark text-sm">
          Look at these first: {flagged.map(({ label }) => label.toLowerCase()).join(", ")}.
        </p>
      ) : null}
      <PassportFieldInputs
        draft={draft}
        earlier={earlier}
        formId={formId}
        onChange={onChange}
        required={verifying}
        warnings={warnings}
      />
    </div>
  );
}

/** The browser neither remembers nor corrects a passport detail. */
const PLAIN_TEXT = { autoComplete: "off", maxLength: 80, spellCheck: false };

/** The same details for someone who may look at a passport but not decide its check. */
export function PassportCheckFacts({
  details,
  draft,
  hasPicture,
}: Pick<PassportCheckFieldsProps, "details" | "draft" | "hasPicture">) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <FormNote>You can look at these details, but not change them or decide the check.</FormNote>
      <CheckNotices details={details} hasPicture={hasPicture} />
      <TravellerName details={details} />
      {PASSPORT_FIELDS.map((field) => (
        <FormFact
          detail={[
            ...fieldWarnings(field.name, details.warnings),
            field.name === "expiryDate" && isExpired(draft.expiryDate)
              ? "This passport has expired."
              : "",
          ]
            .filter(Boolean)
            .join(" ")}
          key={field.name}
          label={field.label}
          value={fieldText(field, draft)}
        />
      ))}
    </div>
  );
}
