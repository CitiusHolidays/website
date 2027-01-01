"use client";

import { Calendar } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useFieldMessage } from "@/components/portal/formChecksContext";
import { useReportUnsavedChanges } from "@/components/portal/PortalUnsavedChanges";
import { inputVariants } from "@/components/ui/application-field-variants";
import {
  displayDateFromIsoDay,
  formatDisplayDateInputDigits,
  isoDayFromDisplayDate,
} from "@/lib/formatDate";
import { birthDateAsWritten } from "@/lib/portal/birthDate";
import { REAL_DATE_MESSAGE } from "@/lib/portal/realDate";

const FIELD_CLASS = `${inputVariants({ surface: "staff" })} portal-field pe-10 tabular-nums`;
const NON_DIGIT_PATTERN = /\D/g;

/**
 * What leaving the field with a wrong date leads to. The press that leaves it may be on a button
 * below: a message drawn in the middle of it would push the button away and the press would miss,
 * so the message waits until the press is over.
 */
function useWrongDate(isEditing) {
  const [wrong, setWrong] = useState("no");
  const pressed = useRef(false);
  useEffect(() => {
    if (!isEditing) {
      return;
    }
    let timer;
    const press = () => {
      pressed.current = true;
    };
    // A touch comes as the same mouse events. The click follows the release at once, so a timer is
    // after both.
    const release = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        pressed.current = false;
        setWrong((now) => (now === "waiting" ? "shown" : now));
      });
    };
    document.addEventListener("mousedown", press, true);
    document.addEventListener("mouseup", release, true);
    document.addEventListener("dragend", release, true);
    return () => {
      clearTimeout(timer);
      pressed.current = false;
      document.removeEventListener("mousedown", press, true);
      document.removeEventListener("mouseup", release, true);
      document.removeEventListener("dragend", release, true);
    };
  }, [isEditing]);
  return {
    clear: () => setWrong("no"),
    show: () => {
      const next = pressed.current ? "waiting" : "shown";
      setWrong((now) => (now === "shown" ? now : next));
    },
    shown: wrong === "shown",
  };
}

/** The typed text, kept until it is a real date, and the handlers that commit it as an ISO day. */
function useDateDraft(value, onChange, isBirthDate) {
  /** In-progress edit for the current `value`; null = show display from prop. */
  const [editState, setEditState] = useState(null);

  // A date stored in an older format is shown as it is stored, never as an empty field.
  const propDisplay = displayDateFromIsoDay(value) || String(value ?? "");
  const isEditing = editState !== null && editState.committedValue === value;
  const text = isEditing ? editState.draft : propDisplay;
  const { clear, show, shown } = useWrongDate(isEditing);
  const showInvalid = shown && isEditing;
  // The form has to know at once, also while the person still types.
  const unread = isEditing && text.trim() !== "" && !isoDayFromDisplayDate(text);
  useReportUnsavedChanges(isEditing && text !== propDisplay);

  const beginEdit = (draft) => {
    setEditState({ committedValue: value, draft });
    clear();
  };

  const commit = (raw) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      onChange("");
      setEditState(null);
      clear();
      return;
    }
    const iso = isoDayFromDisplayDate(trimmed);
    if (!iso) {
      show();
      return;
    }
    onChange(isBirthDate ? birthDateAsWritten(trimmed, iso) : iso);
    setEditState(null);
    clear();
  };
  /** Only typed text is committed: passing through the field leaves the stored date as it is. */
  const commitTyped = () => {
    if (isEditing) {
      commit(text);
    }
  };
  const handleTextChange = (event) => {
    const next = formatDisplayDateInputDigits(event.target.value);
    beginEdit(next);
    const digits = next.replace(NON_DIGIT_PATTERN, "");
    if (digits.length === 8) {
      const iso = isoDayFromDisplayDate(next);
      if (iso) {
        onChange(iso);
        setEditState(null);
      }
    }
  };
  const handleKeyDown = (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      commitTyped();
    }
  };
  const handleCalendarChange = (event) => {
    onChange(event.target.value);
    setEditState(null);
    clear();
  };
  return {
    commitTyped,
    handleCalendarChange,
    handleKeyDown,
    handleTextChange,
    showInvalid,
    text,
    unread,
  };
}

/** The line under the field: what the form found when it was saved, or that the text is no date. */
function useDateLine({ ariaInvalid, id, invalidMessage, showInvalid }) {
  const formMessage = useFieldMessage(id);
  // Where the field around it shows a line of its own, one line is enough.
  const line = ariaInvalid ? "" : formMessage || (showInvalid ? invalidMessage : "");
  return {
    line,
    lineId: line ? `${id}-invalid` : "",
    wrong: Boolean(ariaInvalid || showInvalid || formMessage),
  };
}

function DateLine({ id, text }) {
  return text ? (
    <span
      className="mt-1.5 block text-[length:var(--portal-meta-size)] text-portal-danger"
      id={id}
      role="alert"
    >
      {text}
    </span>
  ) : null;
}

/**
 * Date field that shows and accepts DD/MM/YYYY while storing ISO `YYYY-MM-DD`. `invalidMessage` is
 * shown under the field when the typed text is not a date; without it only the border turns red,
 * until a `PortalForm` around it is saved. `isBirthDate`: a two-figure year is never in the future.
 */
export function PortalDateInput({
  value = "",
  onChange,
  className = "",
  inputClassName = "",
  invalidMessage = "",
  placeholder = "DD/MM/YYYY",
  "aria-describedby": ariaDescribedBy = undefined,
  "aria-invalid": ariaInvalid = undefined,
  "aria-label": ariaLabel,
  "data-field-key": fieldKey = undefined,
  "data-field-label": fieldLabel = ariaLabel,
  id: idProp,
  isBirthDate = false,
  required = false,
  disabled = false,
  name,
}) {
  const autoId = useId();
  const id = idProp || autoId;
  const {
    commitTyped,
    handleCalendarChange,
    handleKeyDown,
    handleTextChange,
    showInvalid,
    text,
    unread,
  } = useDateDraft(value, onChange, isBirthDate);
  const showPicker = (event) => event.currentTarget.showPicker?.();
  const { line, lineId, wrong } = useDateLine({ ariaInvalid, id, invalidMessage, showInvalid });

  const field = (
    <span className={`relative block ${invalidMessage ? "" : className}`.trim()}>
      <input
        aria-describedby={[ariaDescribedBy, lineId].filter(Boolean).join(" ") || undefined}
        aria-invalid={wrong || undefined}
        aria-label={ariaLabel}
        autoComplete="off"
        className={`${FIELD_CLASS} ${inputClassName}`.trim()}
        data-field-key={fieldKey}
        data-field-label={fieldLabel}
        data-field-type="date"
        data-invalid-message={unread ? invalidMessage || REAL_DATE_MESSAGE : undefined}
        disabled={disabled}
        id={id}
        inputMode="numeric"
        name={name}
        onBlur={commitTyped}
        onChange={handleTextChange}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        required={required}
        type="text"
        value={text}
      />
      <Calendar
        aria-hidden
        className="pointer-events-none absolute end-3 top-1/2 size-4 -translate-y-1/2 text-brand-muted"
      />
      <input
        aria-label={ariaLabel ? `${ariaLabel} calendar picker` : "Open calendar picker"}
        className="absolute end-0 top-1/2 size-11 -translate-y-1/2 cursor-pointer opacity-0 disabled:cursor-not-allowed"
        disabled={disabled}
        onChange={handleCalendarChange}
        onClick={showPicker}
        tabIndex={-1}
        type="date"
        value={isoDayFromDisplayDate(value) ?? ""}
      />
    </span>
  );
  const lineBelow = <DateLine id={lineId} text={line} />;
  return invalidMessage ? (
    <span className={`block ${className}`.trim()}>
      {field}
      {lineBelow}
    </span>
  ) : (
    <>
      {field}
      {lineBelow}
    </>
  );
}
