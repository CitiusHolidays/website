"use client";

import { useId } from "react";
import { PortalDateInput } from "@/components/portal/PortalDateInput";
import { getFilterDateRangeError, normalizeDateRange } from "@/lib/portal/periodFilter";

const FILTER_INPUT_STACKED = "portal-period-select";
// On a phone the text is 16px, and DD/MM/YYYY needs more than the width it gets beside its label.
const FILTER_INPUT = `${FILTER_INPUT_STACKED} sm:!w-[9.5rem]`;

const TOOLBAR_ROW_CLASS = "grid grid-cols-1 items-start gap-2 sm:flex sm:flex-wrap sm:items-start";

function rangeLabels(subject) {
  return subject
    ? {
        from: `${subject} from`,
        fromName: `Filter ${subject} from date`,
        to: `${subject} to`,
        toName: `Filter ${subject} to date`,
      }
    : { from: "From", fromName: "Filter from date", to: "To", toName: "Filter to date" };
}

function DateBound({ error, errorId, id, classes, label, name, onChange, value }) {
  return (
    <label className={classes.label} htmlFor={id}>
      <span className="font-medium text-brand-muted text-xs">{label}</span>
      <PortalDateInput
        aria-describedby={errorId}
        aria-invalid={error}
        aria-label={name}
        id={id}
        inputClassName={classes.input}
        onChange={onChange}
        value={value || ""}
      />
    </label>
  );
}

function RangeProblem({ className, id, message }) {
  return message ? (
    <p className={className} id={id} role="alert">
      {message}
    </p>
  ) : null;
}

function layoutClasses({ inlineError, stacked }) {
  if (stacked) {
    return {
      input: FILTER_INPUT_STACKED,
      label: "grid min-w-0 gap-1",
      root: "min-w-0",
      row: "grid items-start gap-3 min-[390px]:grid-cols-2",
    };
  }
  return {
    input: FILTER_INPUT,
    // One label width below sm, so both fields start and end together.
    label: "grid min-w-0 grid-cols-[2.5rem_minmax(0,1fr)] items-center gap-2 sm:flex",
    root: `min-w-0 max-w-full ${inlineError ? "w-full sm:w-auto" : "space-y-1"}`,
    row: TOOLBAR_ROW_CLASS,
  };
}

/**
 * `stacked` puts the two fields side by side under their labels, for the filter menu. `onClear` replaces
 * what "Clear dates" does, for a page where no dates are a choice of their own.
 */
export function PortalDateRangeFilter({
  dateRange,
  setDateRange,
  inlineError = false,
  onClear = null,
  stacked = false,
  subject = "",
}) {
  const fromId = useId();
  const toId = useId();
  const normalized = normalizeDateRange(dateRange);
  const hasRange = Boolean(normalized.from || normalized.to);
  const rangeError = getFilterDateRangeError(normalized);
  const inlineMessage = inlineError ? rangeError : null;
  const inlineErrorId = `${toId}-error`;

  const updateFrom = (from) =>
    setDateRange((current) => normalizeDateRange({ ...current, from: from || null }));
  const updateTo = (to) =>
    setDateRange((current) => normalizeDateRange({ ...current, to: to || null }));
  const clearRange = onClear ?? (() => setDateRange({ from: null, to: null }));

  const labels = rangeLabels(subject);
  const classes = layoutClasses({ inlineError, stacked });

  return (
    <div className={classes.root}>
      <div className={classes.row}>
        <DateBound
          classes={classes}
          id={fromId}
          label={labels.from}
          name={labels.fromName}
          onChange={updateFrom}
          value={normalized.from}
        />
        <div className="min-w-0">
          <DateBound
            classes={classes}
            error={Boolean(rangeError)}
            errorId={inlineMessage ? inlineErrorId : undefined}
            id={toId}
            label={labels.to}
            name={labels.toName}
            onChange={updateTo}
            value={normalized.to}
          />
          <RangeProblem
            className={`mt-1 max-w-full font-medium text-red-600 text-xs ${stacked ? "" : "ml-12 sm:ml-6"}`}
            id={inlineErrorId}
            message={inlineMessage}
          />
        </div>
        {hasRange ? (
          <button
            className="portal-small-btn justify-self-start whitespace-nowrap sm:shrink-0"
            onClick={clearRange}
            type="button"
          >
            Clear dates
          </button>
        ) : null}
      </div>
      <RangeProblem
        className="font-medium text-red-600 text-xs"
        message={inlineError ? null : rangeError}
      />
    </div>
  );
}
