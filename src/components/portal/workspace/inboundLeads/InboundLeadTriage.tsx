"use client";

import { api } from "@convex/_generated/api";
import { useMutation } from "convex/react";
import { type ChangeEvent, type FormEvent, type ReactNode, useId, useState } from "react";
import { useFieldMessage } from "@/components/portal/formChecksContext";
import { FieldMessage, PortalForm } from "@/components/portal/PortalForm";
import { useReportUnsavedChanges } from "@/components/portal/PortalUnsavedChanges";
import { RecordSection } from "@/components/portal/record/RecordSection";
import { useReportRecordBusy } from "@/components/portal/record/recordDrawerContext";
import { SteadyLabel } from "@/components/portal/SteadyLabel";
import { useDueSoonMutation } from "@/components/portal/useDueSoonMutation";
import { Input, Textarea } from "@/components/ui/application-field";
import { inputVariants } from "@/components/ui/application-field-variants";
import { Select } from "@/components/ui/application-select";
import { mapMutationError } from "@/lib/portal/runMutation";
import { DISMISSAL_OPTIONS, type InboundLead } from "./inboundLeadPresentation";

const QUERY_TYPES = ["FIT", "Family Group", "MICE", "MICE Bidding", "B2B", "Spiritual"] as const;
const TRAVEL_TYPES = ["Domestic Travel", "International Travel"] as const;
const SELECT_CLASS = `${inputVariants({ surface: "staff" })} portal-field`;
const LINE_CLASS = "text-[length:var(--portal-meta-size)]";
const MAX_NOTES_WORDS = 30;
const WORD_SEPARATOR = /\s+/;

function countWords(value: string | undefined) {
  const text = (value ?? "").trim();
  return text ? text.split(WORD_SEPARATOR).length : 0;
}

function formFrom(lead: InboundLead) {
  const notes = lead.notes ?? "";
  return {
    clientName: lead.clientName,
    contactMobile: lead.contactMobile ?? "",
    contactPerson: "",
    destination: lead.destination ?? "",
    notes: countWords(notes) <= MAX_NOTES_WORDS ? notes : "",
    paxCount: String(lead.paxCount || 1),
    queryType: "FIT",
    salesOwnerName: "",
    salesOwnerStaffId: "",
    travelEndDate: "",
    travelStartDate: lead.travelStartDate ?? "",
    travelType: "International Travel",
  };
}

type LeadForm = ReturnType<typeof formFrom>;

type DismissalReason = (typeof DISMISSAL_OPTIONS)[number]["value"];

interface FieldControl {
  "aria-describedby"?: string;
  "aria-invalid"?: true;
  "data-field-label": string;
  id: string;
}

function Field({
  children,
  label,
  wide = false,
}: {
  children: (control: FieldControl) => ReactNode;
  label: string;
  wide?: boolean;
}) {
  const id = useId();
  const message = useFieldMessage(id);
  return (
    <div className={wide ? "col-span-2 min-w-0" : "min-w-0"}>
      <label className="mb-1.5 block font-medium text-brand-dark text-sm" htmlFor={id}>
        {label}
      </label>
      {children({
        "aria-describedby": message ? `${id}-message` : undefined,
        "aria-invalid": message ? true : undefined,
        "data-field-label": label,
        id,
      })}
      <FieldMessage fieldId={id} id={`${id}-message`} />
    </div>
  );
}

function NotesField({
  lead,
  onChange,
  value,
}: {
  lead: InboundLead;
  onChange: (event: ChangeEvent<HTMLTextAreaElement>) => void;
  value: string;
}) {
  const helpId = useId();
  const errorId = useId();
  const words = countWords(value);
  const overLimit = words > MAX_NOTES_WORDS;
  return (
    <Field label="Notes" wide>
      {(control) => (
        <>
          <Textarea
            {...control}
            aria-describedby={overLimit ? `${helpId} ${errorId}` : helpId}
            aria-invalid={overLimit || undefined}
            aria-label="Query notes"
            className="portal-field block min-h-24"
            name="notes"
            onChange={onChange}
            value={value}
          />
          <p className={`mt-1.5 text-brand-muted ${LINE_CLASS}`} id={helpId}>
            {countWords(lead.notes) > MAX_NOTES_WORDS
              ? `The notes of this lead are too long for a Query, so they stay on the lead. Write up to ${MAX_NOTES_WORDS} words here.`
              : `${words}/${MAX_NOTES_WORDS} words`}
          </p>
          {overLimit ? (
            <p className={`mt-1 text-portal-danger ${LINE_CLASS}`} id={errorId} role="alert">
              Query Notes must be {MAX_NOTES_WORDS} words or fewer.
            </p>
          ) : null}
        </>
      )}
    </Field>
  );
}

function TriageError({ children }: { children: string }) {
  return children ? (
    <p aria-live="assertive" className="mt-3 text-portal-danger text-sm" role="alert">
      {children}
    </p>
  ) : null;
}

interface TriageStep {
  /** Another step of this lead is running, or this one. */
  busy: boolean;
  error: string;
  running: boolean;
}

function ConvertSection({
  busy,
  error,
  lead,
  onConvert,
  running,
}: TriageStep & { lead: InboundLead; onConvert: (form: LeadForm) => Promise<boolean> }) {
  const [saved, setSaved] = useState(() => formFrom(lead));
  const [form, setForm] = useState(saved);
  useReportUnsavedChanges(JSON.stringify(form) !== JSON.stringify(saved));
  const change = (field: keyof LeadForm) => (value: string) =>
    setForm((current) => ({ ...current, [field]: value }));
  const changeField = ({ currentTarget }: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { name, value } = currentTarget;
    setForm((current) => ({ ...current, [name]: value }));
  };
  const convertLead = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (countWords(form.notes) <= MAX_NOTES_WORDS && (await onConvert(form))) {
      setSaved(form);
    }
  };
  return (
    <RecordSection title="Convert to Sales Query">
      <PortalForm className="grid grid-cols-2 gap-x-3 gap-y-4" onSubmit={convertLead} saving={busy}>
        <Field label="Client name" wide>
          {(control) => (
            <Input
              {...control}
              className="portal-field"
              name="clientName"
              onChange={changeField}
              required
              value={form.clientName}
            />
          )}
        </Field>
        <Field label="Destination">
          {(control) => (
            <Input
              {...control}
              className="portal-field"
              name="destination"
              onChange={changeField}
              value={form.destination}
            />
          )}
        </Field>
        <Field label="Pax">
          {(control) => (
            <Input
              {...control}
              aria-label="Number of passengers"
              className="portal-field"
              min="1"
              name="paxCount"
              onChange={changeField}
              required
              type="number"
              value={form.paxCount}
            />
          )}
        </Field>
        <Field label="Query type">
          {(control) => (
            <Select
              {...control}
              aria-label="Query type"
              className={SELECT_CLASS}
              onValueChange={change("queryType")}
              options={QUERY_TYPES.map((option) => ({ label: option, value: option }))}
              value={form.queryType}
            />
          )}
        </Field>
        <Field label="Travel type">
          {(control) => (
            <Select
              {...control}
              aria-label="Travel type"
              className={SELECT_CLASS}
              onValueChange={change("travelType")}
              options={TRAVEL_TYPES.map((option) => ({ label: option, value: option }))}
              value={form.travelType}
            />
          )}
        </Field>
        {/* The browser's own date field refuses a half-typed date, so it is never dropped on convert. */}
        <Field label="Travel start">
          {(control) => (
            <Input
              {...control}
              aria-label="Travel start date"
              className="portal-field"
              name="travelStartDate"
              onChange={changeField}
              type="date"
              value={form.travelStartDate}
            />
          )}
        </Field>
        <Field label="Travel end">
          {(control) => (
            <Input
              {...control}
              aria-label="Travel end date"
              className="portal-field"
              name="travelEndDate"
              onChange={changeField}
              type="date"
              value={form.travelEndDate}
            />
          )}
        </Field>
        <NotesField lead={lead} onChange={changeField} value={form.notes} />
        <div className="col-span-2">
          <button
            className="portal-primary-btn w-full justify-center"
            disabled={busy}
            type="submit"
          >
            {running ? "Converting…" : "Convert to Query"}
          </button>
          <TriageError>{error}</TriageError>
        </div>
      </PortalForm>
    </RecordSection>
  );
}

function DismissSection({
  busy,
  error,
  onDismiss,
  running,
}: TriageStep & { onDismiss: (reason: DismissalReason) => void }) {
  const [reason, setReason] = useState<DismissalReason>("not_qualified");
  const choose = (value: string) =>
    setReason(DISMISSAL_OPTIONS.find((option) => option.value === value)?.value ?? "not_qualified");
  const dismiss = () => onDismiss(reason);
  return (
    <RecordSection title="Dismiss from Pending Sales">
      <div className="flex items-end gap-3">
        <div className="min-w-0 flex-1">
          <Field label="Reason">
            {(control) => (
              <Select
                {...control}
                className={SELECT_CLASS}
                disabled={busy}
                onValueChange={choose}
                options={DISMISSAL_OPTIONS}
                value={reason}
              />
            )}
          </Field>
        </div>
        <button
          className="portal-small-btn min-h-11 shrink-0"
          disabled={busy}
          onClick={dismiss}
          type="button"
        >
          <SteadyLabel label="Dismiss lead" saving={running} />
        </button>
      </div>
      <TriageError>{error}</TriageError>
    </RecordSection>
  );
}

const IDLE = { error: "", running: false, step: "" };

/** What can be done with a pending lead. `onDone` gets the sentence that says what happened. */
export function InboundLeadTriage({
  lead,
  onDone,
}: {
  lead: InboundLead;
  onDone: (message: string) => void;
}) {
  const convert = useDueSoonMutation(api.crm.inboundQueryIntents.convertToQuery);
  const dismiss = useMutation(api.crm.inboundQueryIntents.dismiss);
  const [state, setState] = useState(IDLE);
  useReportRecordBusy(state.running);

  const run = async (step: string, command: () => Promise<string>, fallback: string) => {
    setState({ error: "", running: true, step });
    try {
      onDone(await command());
      setState(IDLE);
      return true;
    } catch (error) {
      setState({ error: mapMutationError(error, fallback), running: false, step });
      return false;
    }
  };
  const convertLead = ({ paxCount, queryType, travelType, ...form }: LeadForm) =>
    run(
      "convert",
      async () => {
        const { queryCode, replayed } = await convert({
          ...form,
          intentId: lead._id,
          paxCount: Number(paxCount),
          queryType: QUERY_TYPES.find((type) => type === queryType) ?? "FIT",
          travelType: TRAVEL_TYPES.find((type) => type === travelType) ?? "International Travel",
        });
        if (replayed) {
          throw new Error(
            `Somebody else made ${queryCode} from this lead already, so what you typed here is not in it. It is still here. Open ${queryCode} to add it there.`
          );
        }
        return `${queryCode} created and linked to this inbound lead.`;
      },
      "Unable to convert this lead."
    );
  const dismissLead = (reason: DismissalReason) =>
    run(
      "dismiss",
      async () => {
        await dismiss({ dismissalReason: reason, intentId: lead._id });
        return "Lead dismissed. You can still open it and read what the person sent.";
      },
      "Unable to dismiss this lead."
    );
  const stepState = (step: string): TriageStep => ({
    busy: state.running,
    error: state.step === step ? state.error : "",
    running: state.running && state.step === step,
  });
  return (
    <>
      <ConvertSection {...stepState("convert")} lead={lead} onConvert={convertLead} />
      <DismissSection {...stepState("dismiss")} onDismiss={dismissLead} />
    </>
  );
}
