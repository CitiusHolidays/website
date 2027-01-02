"use client";

import { api } from "@convex/_generated/api";
import { useAction } from "convex/react";
import { Loader2 } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { PortalForm } from "@/components/portal/PortalForm";
import { Select } from "@/components/portal/PortalModalForm";
import { useReportUnsavedChanges } from "@/components/portal/PortalUnsavedChanges";
import { Button } from "@/components/ui/application-button";
import { formatConvexError } from "../portalWorkspaceListHelpers";
import { PassportCheckFields } from "./PassportCheckFields";
import {
  CORRECTION_REASONS,
  changedWhileOpen,
  dateProblems,
  doubtsAbout,
  draftOf,
  fieldsOf,
  fieldsToLookAt,
  PASSPORT_FIELDS,
  type PassportCheck,
  type PassportDraft,
  type PassportFieldName,
  passportFieldId,
  typedChanges,
  withBlanksFilled,
} from "./passportCheckPresentation";
import type { PictureReading } from "./usePassportCheck";

type Decision = "correction_required" | "verified";

const SECONDARY = "portal-small-btn min-h-11 border-brand-border text-brand-dark lg:min-h-9";
const PRIMARY =
  "portal-small-btn inline-flex min-h-11 items-center gap-1 bg-citius-blue text-white hover:bg-citius-blue/90 lg:min-h-9";
const REASON_OPTIONS = [{ label: "Choose a reason", value: "" }, ...CORRECTION_REASONS];

/** Moves to a field once its own part of the window is on screen. */
function useFocusOnce(id: string, skip = false) {
  const idRef = useRef(skip ? "" : id);
  useEffect(() => document.getElementById(idRef.current)?.focus(), []);
}

/** A field in focus would open the keyboard of a phone over the scan. */
const isTouchScreen = () => window.matchMedia("(pointer: coarse)").matches;

/**
 * Enter in a field does nothing, so nobody verifies a passport while they correct it. Control or
 * Command with Enter decides from anywhere in the form. A date reads its own Enter first, and the form
 * is sent after that.
 */
function sendOnShortcut(event: KeyboardEvent<HTMLFormElement>) {
  if (event.key !== "Enter" || event.nativeEvent.isComposing) {
    return;
  }
  const form = event.currentTarget;
  if (event.ctrlKey || event.metaKey) {
    event.preventDefault();
    if (!event.repeat) {
      setTimeout(() => form.requestSubmit());
    }
  } else if (event.target instanceof HTMLInputElement) {
    event.preventDefault();
  }
}

function ReasonField({
  id,
  onChange,
  value,
}: {
  id: string;
  onChange: (reason: string) => void;
  value: string;
}) {
  useFocusOnce(id);
  return (
    <Select
      fieldKey="reason"
      id={id}
      label="What needs correcting"
      onChange={onChange}
      options={REASON_OPTIONS}
      required
      value={value}
    />
  );
}

function SendButton({ label, saving }: { label: string; saving: boolean }) {
  const words = saving ? "Saving…" : label;
  return (
    <Button
      aria-keyshortcuts="Control+Enter Meta+Enter"
      className={PRIMARY}
      disabled={saving}
      type="submit"
    >
      {saving ? <Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" /> : null}
      {words}
    </Button>
  );
}

/** The decision, by itself: what is chosen, whether it is on its way and what the server answered. */
function useDecision({
  details,
  onDecided,
  savingRef,
}: {
  details: PassportCheck;
  onDecided: (decision: Decision) => void;
  savingRef: { current: boolean };
}) {
  const decide = useAction(api.crm.passportCheckActions.decidePassportCheck);
  const [decision, setDecision] = useState<Decision>("verified");
  const [reason, setReason] = useState<string>(details.reason ?? "");
  const [saving, setSaving] = useState(false);
  const [refusal, setRefusal] = useState("");
  const send = async (draft: PassportDraft) => {
    if (savingRef.current) {
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setRefusal("");
    let failure = "";
    try {
      const answer = await decide({
        answersDuplicate: true,
        decision,
        fields: fieldsOf(draft),
        reason:
          decision === "correction_required"
            ? CORRECTION_REASONS.find(({ value }) => value === reason)?.value
            : undefined,
        revision: details.revision,
        shownName: {
          fullName: details.fullName,
          givenNames: details.givenNames,
          surname: details.surname,
        },
        travellerId: details.travellerId,
      });
      if ("duplicateOf" in answer) {
        failure = `${answer.duplicateOf} on this Job Card has the same passport number. Correct one of them before marking this passport verified.`;
      }
    } catch (error) {
      failure = formatConvexError(error, "The decision was not saved. Try again.");
    }
    savingRef.current = false;
    setSaving(false);
    setRefusal(failure);
    if (!failure) {
      onDecided(decision);
    }
  };
  const choose = (next: Decision) => {
    setDecision(next);
    setRefusal("");
  };
  return { choose, decision, reason, refusal, saving, send, setReason };
}

function CheckFooter({
  changes,
  check,
  formId,
  onOpenAgain,
}: {
  changes: Partial<PassportDraft>;
  check: ReturnType<typeof useDecision>;
  formId: string;
  onOpenAgain: (typed: Partial<PassportDraft>) => void;
}) {
  const { choose, decision, reason, refusal, saving, setReason } = check;
  const correcting = decision === "correction_required";
  const correctionRef = useRef<HTMLButtonElement>(null);
  const back = () => {
    choose("verified");
    // The button that led here is drawn again, and the keyboard goes back to it.
    setTimeout(() => correctionRef.current?.focus());
  };
  return (
    <div
      className="shrink-0 space-y-3 border-brand-border border-t bg-white px-4 py-3 sm:px-6"
      data-foot-bar="true"
    >
      {refusal ? (
        <p className="portal-form-alert" role="alert">
          {refusal}
          {changedWhileOpen(refusal) && Object.keys(changes).length > 0
            ? " What you typed is still here, and will be shown beside the new details."
            : ""}
        </p>
      ) : null}
      {changedWhileOpen(refusal) ? (
        <div className="flex justify-end">
          <Button className={PRIMARY} onClick={() => onOpenAgain(changes)} type="button">
            Open it again
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-end justify-end gap-3">
          {correcting ? (
            <div className="min-w-0 flex-1 basis-64">
              <ReasonField
                id={passportFieldId(formId, "reason")}
                onChange={setReason}
                value={reason}
              />
            </div>
          ) : (
            <p className="hidden flex-1 text-[length:var(--portal-meta-size)] text-brand-muted lg:block">
              Ctrl + Enter (⌘ + Enter on a Mac) says it matches.
            </p>
          )}
          <DecisionButtons
            correcting={correcting}
            correctionRef={correctionRef}
            onBack={back}
            onCorrect={() => choose("correction_required")}
            saving={saving}
          />
        </div>
      )}
    </div>
  );
}

function DecisionButtons({
  correcting,
  correctionRef,
  onBack,
  onCorrect,
  saving,
}: {
  correcting: boolean;
  correctionRef: Ref<HTMLButtonElement>;
  onBack: () => void;
  onCorrect: () => void;
  saving: boolean;
}) {
  return correcting ? (
    <div className="flex gap-2">
      <Button className={SECONDARY} disabled={saving} onClick={onBack} type="button">
        Back
      </Button>
      <SendButton label="Send back" saving={saving} />
    </div>
  ) : (
    <div className="flex gap-2">
      <Button
        className={SECONDARY}
        disabled={saving}
        onClick={onCorrect}
        ref={correctionRef}
        type="button"
      >
        Needs a correction
      </Button>
      <SendButton label="It matches" saving={saving} />
    </div>
  );
}

const READING_WORDS = {
  read: "The passport was read and the blank fields are filled in. Compare each one with the picture.",
  reading: "Reading the passport… You can go on typing.",
  unread: "The passport could not be read by itself. Type the details from the picture.",
} as const satisfies Record<PictureReading["status"], string>;

function ReadingNote({ reading }: { reading: PictureReading | null }) {
  return reading ? (
    <p className="mb-4 rounded-md bg-brand-light px-3 py-2 text-brand-dark text-sm" role="status">
      {READING_WORDS[reading.status]}
    </p>
  ) : null;
}

/** Compares the details with the scan, and decides. What is typed lives here and goes with it. */
export function PassportCheckForm({
  details,
  earlier,
  hasPicture,
  heading,
  onDecided,
  onOpenAgain,
  reading,
  savingRef,
  scanPane,
}: {
  details: PassportCheck;
  earlier?: Partial<PassportDraft>;
  hasPicture: boolean;
  heading?: ReactNode;
  onDecided: (decision: Decision) => void;
  onOpenAgain: (typed: Partial<PassportDraft>) => void;
  reading: PictureReading | null;
  savingRef: { current: boolean };
  scanPane: ReactNode;
}) {
  const formId = useId();
  const [opened] = useState(() => draftOf(details.fields));
  const [draft, setDraft] = useState(opened);
  const [filledFrom, setFilledFrom] = useState<PictureReading | null>(null);
  if (reading?.status === "read" && reading !== filledFrom) {
    // A picture uploaded here was read: what is blank is filled in, what was typed stays.
    setFilledFrom(reading);
    setDraft((current) => withBlanksFilled(current, reading.fields));
  }
  const shown =
    reading?.status === "read"
      ? { ...details, warnings: [...details.warnings, ...doubtsAbout(draft, reading)] }
      : details;
  const check = useDecision({ details, onDecided, savingRef });
  const changes = typedChanges(draft, opened);
  useReportUnsavedChanges(Object.keys(changes).length > 0);
  const [first = PASSPORT_FIELDS[0]] = fieldsToLookAt(opened, details.warnings);
  useFocusOnce(passportFieldId(formId, first.name), isTouchScreen());

  const change = (name: PassportFieldName, value: string) => {
    // What is on its way to the server stays what is on screen.
    if (!check.saving) {
      setDraft((current) => ({ ...current, [name]: value }));
    }
  };
  const correcting = check.decision === "correction_required";
  const problems = () => ({
    ...dateProblems(draft, opened, !correcting),
    reason: correcting && !check.reason ? "Choose what needs correcting." : "",
  });
  return (
    <PortalForm
      autoComplete="off"
      className="flex min-h-0 flex-1 flex-col"
      onKeyDown={sendOnShortcut}
      onSubmit={(event) => {
        event.preventDefault();
        return check.send(draft);
      }}
      problems={problems}
      saving={check.saving}
    >
      <div className="min-h-0 flex-1 overflow-y-auto lg:grid lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:overflow-hidden">
        {scanPane}
        <div className="p-4 sm:p-6 lg:min-h-0 lg:overflow-y-auto">
          {heading}
          <ReadingNote reading={reading} />
          <PassportCheckFields
            details={shown}
            draft={draft}
            earlier={earlier}
            formId={formId}
            hasPicture={hasPicture}
            isBeingRead={reading !== null && reading.status !== "unread"}
            onChange={change}
            verifying={!correcting}
          />
        </div>
      </div>
      <CheckFooter changes={changes} check={check} formId={formId} onOpenAgain={onOpenAgain} />
    </PortalForm>
  );
}
