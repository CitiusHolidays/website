"use client";

import { formatMoney as money } from "@convex/lib/money";
import { Loader2 } from "lucide-react";
import { useId, useState } from "react";
import { EntityModalFieldSection } from "@/components/portal/entityModal/EntityModalFieldSection";
import { useFieldMessage } from "@/components/portal/formChecksContext";
import { usePortalConfirm } from "@/components/portal/PortalConfirmDialog";
import { PortalDateInput } from "@/components/portal/PortalDateInput";
import { usePortalToast } from "@/components/portal/PortalToast";
import { useFormStillOpen } from "@/components/portal/useFormStillOpen";
import { Button } from "@/components/ui/application-button";
import { Checkbox } from "@/components/ui/application-checkbox";
import { Input as StaffInput, Textarea as StaffTextarea } from "@/components/ui/application-field";
import { inputVariants } from "@/components/ui/application-field-variants";
import { Select as StaffSelect } from "@/components/ui/application-select";
import { formatDisplayDate as displayDate } from "@/lib/formatDate";
import { requestDocumentPreview } from "@/lib/portal/documentPreview";
import { REAL_DATE_MESSAGE } from "@/lib/portal/realDate";
import { mapMutationError } from "@/lib/portal/runMutation";
import { isRuntimeString } from "../../lib/runtimeValues";

function formatFileSize(bytes) {
  if (!bytes) {
    return "0 B";
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const formatDate = displayDate;

const MAX_QUERY_ATTACHMENT_BYTES = 15 * 1024 * 1024;
const QUERY_ATTACHMENT_ACCEPT =
  ".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.jpg,.jpeg,.png,.webp,.gif";
const WHITESPACE_PATTERN = /\s+/;

async function uploadEntityFiles({ entityId, idField, files, generateUploadUrl, attachFile }) {
  const uploadArgs = { [idField]: entityId };
  await Promise.all(
    files.map(async (file) => {
      if (file.size > MAX_QUERY_ATTACHMENT_BYTES) {
        throw new Error(`${file.name} exceeds the 15 MB limit.`);
      }
      const uploadUrl = await generateUploadUrl(uploadArgs);
      const uploadRes = await fetch(uploadUrl, {
        body: file,
        headers: { "Content-Type": file.type || "application/octet-stream" },
        method: "POST",
      });
      if (!uploadRes.ok) {
        throw new Error(`Unable to upload ${file.name}. Try again.`);
      }
      const { storageId } = await uploadRes.json();
      await attachFile({
        [idField]: entityId,
        fileName: file.name,
        fileSize: file.size,
        mimeType: file.type || "application/octet-stream",
        storageId,
      });
    })
  );
}

function openPortalFile(url) {
  return requestDocumentPreview({ sourceUrl: String(url) });
}

function openQueryAttachment(attachmentId, _getQueryAttachmentUrl, kind = "query") {
  let routeKind = "query";
  if (kind === "proposal") {
    routeKind = "proposal";
  } else if (kind === "expense") {
    routeKind = "expense";
  }
  return openPortalFile(`/api/portal/files/${routeKind}/${encodeURIComponent(attachmentId)}`);
}

function openFinalizedProposalPdf(proposalId, _getFinalizedPdfUrl) {
  return openPortalFile(`/api/portal/files/proposal-finalized/${encodeURIComponent(proposalId)}`);
}

const MAX_QUERY_NOTES_WORDS = 30;

function countWords(value) {
  const trimmed = String(value || "").trim();
  if (!trimmed) {
    return 0;
  }
  return trimmed.split(WHITESPACE_PATTERN).length;
}

function truncateToMaxWords(value, maxWords) {
  const words = String(value || "")
    .trim()
    .split(WHITESPACE_PATTERN)
    .filter(Boolean);
  if (words.length <= maxWords) {
    return value;
  }
  return words.slice(0, maxWords).join(" ");
}

function formatNotesPreview(value, maxWords = MAX_QUERY_NOTES_WORDS) {
  const text = String(value || "").trim();
  if (!text) {
    return "-";
  }
  const words = text.split(WHITESPACE_PATTERN).filter(Boolean);
  const display = words.length > maxWords ? `${words.slice(0, maxWords).join(" ")}…` : text;
  return (
    <span
      className="block max-w-[220px] whitespace-normal break-words text-brand-muted text-xs leading-snug"
      title={text}
    >
      {display}
    </span>
  );
}

function useFormFieldChange(onChange, formField) {
  return (value) => {
    if (formField) {
      onChange(formField, value);
      return;
    }
    onChange(value);
  };
}

const HELP_CLASS = "mt-1.5 text-[length:var(--portal-meta-size)] text-brand-muted";
const RECORD_ID_PATTERN = /^[a-z0-9]{32}$/;

/** A field's label with the mark that says it must be filled in. */
function FieldLabel({ label, required }) {
  return (
    <>
      {label}
      {required ? (
        <>
          <span aria-hidden="true" className="text-brand-muted">
            {" "}
            *
          </span>
          <span className="sr-only"> required</span>
        </>
      ) : null}
    </>
  );
}

function FieldLabelText({ label, required }) {
  return (
    <span className="mb-1.5 block font-medium text-brand-dark text-sm">
      <FieldLabel label={label} required={required} />
    </span>
  );
}

/** Ids for the lines under a field, joined for its `aria-describedby`. */
function fieldLineIds(fieldId, { count = false, error, help }) {
  const helpId = help ? `${fieldId}-help` : "";
  const errorId = error ? `${fieldId}-error` : "";
  const countId = count ? `${fieldId}-count` : "";
  return {
    countId,
    describedBy: [helpId, errorId, countId].filter(Boolean).join(" ") || undefined,
    errorId,
    helpId,
  };
}

function FieldLines({ error, errorId, help, helpId }) {
  return (
    <>
      {help ? (
        <p className={HELP_CLASS} id={helpId}>
          {help}
        </p>
      ) : null}
      {error ? (
        <p className="mt-1.5 text-[length:var(--portal-meta-size)] text-portal-danger" id={errorId}>
          {error}
        </p>
      ) : null}
    </>
  );
}

function Input({
  error: ownError = "",
  fieldKey = "",
  formField = "",
  help = "",
  label,
  value,
  onChange,
  type = "text",
  required = false,
  placeholder = "",
  id: idProp = "",
  ...rest
}) {
  const autoId = useId();
  const fieldId = idProp || autoId;
  const error = useFieldMessage(fieldId, ownError);
  const { describedBy, errorId, helpId } = fieldLineIds(fieldId, { error, help });
  const changeValue = useFormFieldChange(onChange, formField);
  const handleInputChange = (event) => changeValue(event.target.value);
  const fieldProps = {
    "aria-describedby": describedBy,
    "aria-invalid": Boolean(error) || undefined,
    className: "portal-field",
    "data-field-key": fieldKey || formField,
    "data-field-label": label,
    id: fieldId,
    onChange: handleInputChange,
    placeholder: rest.readOnly ? "Not set" : placeholder || undefined,
    required,
    value,
    ...rest,
  };
  return (
    <div className="min-w-0">
      {type === "date" ? (
        <>
          {/* Beside its label, not in it: the date field prints its own message, which is not its name. */}
          <label className="block" htmlFor={fieldId}>
            <FieldLabelText label={label} required={required} />
          </label>
          <PortalDateInput
            aria-describedby={describedBy}
            aria-invalid={Boolean(error) || undefined}
            className="w-full"
            data-field-key={fieldKey || formField}
            data-field-label={label}
            id={fieldId}
            invalidMessage={REAL_DATE_MESSAGE}
            onChange={changeValue}
            placeholder={placeholder || "DD/MM/YYYY"}
            required={required}
            value={value}
            {...rest}
          />
        </>
      ) : (
        <label className="block" htmlFor={fieldId}>
          <FieldLabelText label={label} required={required} />
          {/* Fixed text wraps, so a long record name is never cut. */}
          {rest.readOnly && type === "text" ? (
            <StaffTextarea {...fieldProps} rows={1} />
          ) : (
            <StaffInput {...fieldProps} type={type} />
          )}
        </label>
      )}
      <FieldLines error={error} errorId={errorId} help={help} helpId={helpId} />
    </div>
  );
}

/** A linked record can sit outside the loaded list. Say so rather than show its database id. */
function selectOptions(options, value) {
  const normalized = options.map((option) =>
    isRuntimeString(option) ? { label: option, value: option } : option
  );
  if (
    !RECORD_ID_PATTERN.test(String(value ?? "")) ||
    normalized.some((option) => option.value === value)
  ) {
    return normalized;
  }
  return [...normalized, { disabled: true, label: "Current record (not in this list)", value }];
}

function Select({
  disabled = false,
  error: ownError = "",
  fieldKey = "",
  formField = "",
  help = "",
  id: idProp = "",
  label,
  value,
  options,
  onChange,
  required = false,
}) {
  const autoId = useId();
  const fieldId = idProp || autoId;
  const error = useFieldMessage(fieldId, ownError);
  const { describedBy, errorId, helpId } = fieldLineIds(fieldId, { error, help });
  const changeValue = useFormFieldChange(onChange, formField);
  return (
    <div className="min-w-0">
      <label className="block" htmlFor={fieldId}>
        <FieldLabelText label={label} required={required} />
      </label>
      <StaffSelect
        aria-describedby={describedBy}
        aria-invalid={Boolean(error) || undefined}
        className={`${inputVariants({ surface: "staff" })} portal-field`}
        data-field-key={fieldKey || formField}
        data-field-label={label}
        disabled={disabled}
        id={fieldId}
        onValueChange={changeValue}
        options={selectOptions(options, value)}
        required={required}
        value={value}
      />
      <FieldLines error={error} errorId={errorId} help={help} helpId={helpId} />
    </div>
  );
}

function MultiSelectOption({ option, selected, onChange, disabled }) {
  const handleCheckedChange = (checked) => {
    const next = new Set(selected);
    if (checked) {
      next.add(option.value);
    } else {
      next.delete(option.value);
    }
    onChange(Array.from(next));
  };
  return (
    <Checkbox
      aria-label={isRuntimeString(option.label) ? option.label : option.value}
      checked={selected.has(option.value)}
      className="portal-form-option"
      disabled={disabled}
      onCheckedChange={handleCheckedChange}
    >
      <span className="min-w-0">{option.label}</span>
    </Checkbox>
  );
}

const LONG_LIST_LENGTH = 24;
const SHOWN_AT_FIRST = 8;

function keepEnterFromSaving(event) {
  if (event.key === "Enter") {
    event.preventDefault();
  }
}

function matchCount(count, find, finder) {
  if (finder?.waiting) {
    return "Searching…";
  }
  if (finder?.failed) {
    return "The search did not work. Showing only what this page has loaded.";
  }
  if (finder?.more) {
    return `Not every match for “${find}” is shown. Type more of the code or name.`;
  }
  if (count === 0) {
    return `Nothing here matches “${find}”.`;
  }
  return count === 1 ? "1 match" : `${count} matches`;
}

function MultiSelectOptions({ disabled, onChange, options, selected }) {
  return (
    <div className="mt-1.5 grid gap-x-4 sm:grid-cols-2">
      {options.map((option) => (
        <MultiSelectOption
          disabled={disabled}
          key={option.value}
          onChange={onChange}
          option={option}
          selected={selected}
        />
      ))}
    </div>
  );
}

/**
 * A list too long to show whole. It opens short and grows with the form, so the form keeps one
 * scroll area. What is chosen, or was ticked or cleared here, stays in view. With a `finder` the
 * words typed also go to the server, and what it found counts as a match whatever its label says.
 */
function LongMultiSelectOptions({ disabled, finder, label, onChange, options, selected }) {
  const [find, setFind] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [touched, setTouched] = useState(() => new Set(selected));
  const wanted = find.trim().toLowerCase();
  const matches = wanted
    ? options.filter(
        (option) =>
          finder?.found.has(option.value) || String(option.label).toLowerCase().includes(wanted)
      )
    : options;
  const shown = showAll
    ? matches
    : matches.filter(
        (option, index) =>
          index < SHOWN_AT_FIRST || selected.has(option.value) || touched.has(option.value)
      );
  const chosen = options.filter((option) => selected.has(option.value));
  const handleChange = (next) => {
    setTouched(new Set([...touched, ...selected, ...next]));
    onChange(next);
  };
  const handleFind = (event) => {
    setFind(event.target.value);
    finder?.onFind(event.target.value);
  };
  const toggleAll = () => setShowAll(!showAll);
  return (
    <>
      <p className={HELP_CLASS} data-testid="portal-multi-select-chosen">
        {chosen.length === 0
          ? "None selected"
          : `Selected: ${chosen.map((option) => option.label).join(", ")}`}
      </p>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1">
        <StaffInput
          aria-label={`Find in ${label}`}
          autoComplete="off"
          className="portal-field min-w-0 flex-1 basis-56"
          disabled={disabled}
          onChange={handleFind}
          onKeyDown={keepEnterFromSaving}
          placeholder="Find by code or name"
          type="search"
          value={find}
        />
        {matches.length > SHOWN_AT_FIRST ? (
          <button
            aria-expanded={showAll}
            className="min-h-11 font-semibold text-citius-blue text-sm underline-offset-4 hover:underline md:min-h-9"
            onClick={toggleAll}
            type="button"
          >
            {showAll ? "Show fewer" : `Show all ${matches.length}`}
          </button>
        ) : null}
      </div>
      <p
        className={
          matches.length === 0 || finder?.waiting || finder?.failed || finder?.more
            ? HELP_CLASS
            : "sr-only"
        }
        role="status"
      >
        {wanted ? matchCount(matches.length, find.trim(), finder) : ""}
      </p>
      <MultiSelectOptions
        disabled={disabled}
        onChange={handleChange}
        options={shown}
        selected={selected}
      />
    </>
  );
}

function MultiSelect({
  disabled = false,
  fieldKey = "",
  finder,
  formField = "",
  help,
  label,
  onChange,
  options,
  value,
}) {
  const fieldId = useId();
  const error = useFieldMessage(fieldId);
  const { describedBy, errorId, helpId } = fieldLineIds(fieldId, { error, help });
  const normalized = options.map((option) =>
    isRuntimeString(option) ? { label: option, value: option } : option
  );
  const changeValue = useFormFieldChange(onChange, formField);
  const Options =
    finder || normalized.length > LONG_LIST_LENGTH ? LongMultiSelectOptions : MultiSelectOptions;
  return (
    <fieldset
      aria-describedby={describedBy}
      aria-labelledby={`${fieldId}-label`}
      className="col-span-full min-w-0"
      data-field-key={fieldKey || formField}
      id={fieldId}
    >
      <span className="block font-medium text-brand-dark text-sm" id={`${fieldId}-label`}>
        {label}
      </span>
      {help ? (
        <p className={HELP_CLASS} id={helpId}>
          {help}
        </p>
      ) : null}
      <Options
        disabled={disabled}
        finder={finder}
        label={label}
        onChange={changeValue}
        options={normalized}
        selected={new Set(value)}
      />
      <FieldLines error={error} errorId={errorId} />
    </fieldset>
  );
}

function Textarea({
  error: ownError = "",
  fieldKey = "",
  formField = "",
  help = "",
  label,
  value,
  onChange,
  maxWords = 0,
  required = false,
  ...rest
}) {
  const fieldId = useId();
  const error = useFieldMessage(fieldId, ownError);
  const { countId, describedBy, errorId, helpId } = fieldLineIds(fieldId, {
    count: Boolean(maxWords),
    error,
    help,
  });
  const wordCount = countWords(value);
  const changeValue = useFormFieldChange(onChange, formField);
  const updateTextareaValue = (event) => {
    let next = event.target.value;
    if (maxWords) {
      next = truncateToMaxWords(next, maxWords);
    }
    changeValue(next);
  };

  return (
    <div className="col-span-full min-w-0">
      <label className="block" htmlFor={fieldId}>
        <FieldLabelText label={label} required={required} />
        <StaffTextarea
          aria-describedby={describedBy}
          aria-invalid={Boolean(error) || undefined}
          className="portal-field"
          data-field-key={fieldKey || formField}
          data-field-label={label}
          id={fieldId}
          onChange={updateTextareaValue}
          required={required}
          rows={4}
          value={value}
          {...rest}
        />
      </label>
      <FieldLines error={error} errorId={errorId} help={help} helpId={helpId} />
      {maxWords ? (
        <p
          className={`mt-1.5 text-[length:var(--portal-meta-size)] tabular-nums ${wordCount >= maxWords ? "font-medium text-brand-dark" : "text-brand-muted"}`}
          id={countId}
        >
          {wordCount}/{maxWords} words
        </p>
      ) : null}
    </div>
  );
}

/** A worked-out or fixed value among the fields: it reads as text, so nobody tries to type in it. */
function FormFact({ detail, label, value }) {
  return (
    <div className="min-w-0">
      <div className="font-medium text-brand-dark text-sm">{label}</div>
      <div className="mt-1.5 flex min-h-11 items-center font-semibold text-brand-dark text-sm tabular-nums">
        {value}
      </div>
      {detail ? (
        <p className="text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
          {detail}
        </p>
      ) : null}
    </div>
  );
}

const FORM_NOTE_CLASS = {
  danger: "portal-form-alert",
  info: "text-[length:var(--portal-meta-size)] text-brand-muted",
  success: "font-medium text-portal-success text-sm",
};

/** One line about the fields around it. `danger` is for what stops the form from being saved. */
function FormNote({ children, tone = "info" }) {
  return <p className={`col-span-full ${FORM_NOTE_CLASS[tone]}`}>{children}</p>;
}

function LifecycleDates({ items, compact = false }) {
  const visible = (items || []).filter((item) => item.value);
  if (visible.length === 0) {
    return null;
  }
  return (
    <div
      className={`flex flex-wrap gap-x-4 gap-y-1 text-brand-muted ${compact ? "text-xs" : "mb-5 text-[length:var(--portal-meta-size)]"}`}
    >
      {visible.map((item) => (
        <span key={item.label}>
          {item.label}{" "}
          <span className="font-medium text-brand-dark tabular-nums">{formatDate(item.value)}</span>
        </span>
      ))}
    </div>
  );
}

function contractingTotalCost(rowOrForm) {
  return (
    Number(rowOrForm?.contractingLandCost || 0) +
    Number(rowOrForm?.contractingAirlinesCost || 0) +
    Number(rowOrForm?.contractingVisaCost || 0)
  );
}

function proposalCostPerPax(landCostPerPax, airfarePerPax, visaCostPerPax = 0) {
  return (
    Math.max(Number(landCostPerPax) || 0, 0) +
    Math.max(Number(airfarePerPax) || 0, 0) +
    Math.max(Number(visaCostPerPax) || 0, 0)
  );
}

function isQueryConfirmed(rowOrForm) {
  return (
    rowOrForm?.salesStatus === "Order Confirmed" ||
    rowOrForm?.contractingStatus === "Order Confirmed"
  );
}

function ContractingCostFields({ form, updateForm }) {
  return (
    <EntityModalFieldSection title="Contracting cost">
      <Input
        formField="contractingLandCost"
        label="Land Cost (INR)"
        onChange={updateForm}
        type="number"
        value={form.contractingLandCost}
      />
      <Input
        formField="contractingAirlinesCost"
        label="Airlines Cost (INR)"
        onChange={updateForm}
        type="number"
        value={form.contractingAirlinesCost}
      />
      <Input
        formField="contractingVisaCost"
        label="Visa Cost (INR)"
        onChange={updateForm}
        type="number"
        value={form.contractingVisaCost}
      />
      <FormFact label="Total cost" value={money(contractingTotalCost(form))} />
    </EntityModalFieldSection>
  );
}

/** Choose files: label, what is accepted, the native control, then upload progress or its error. */
function FileField({
  error: ownError = "",
  help = "",
  inputId,
  isUploading = false,
  label,
  required = false,
  ...input
}) {
  const error = useFieldMessage(inputId, ownError);
  const { describedBy, errorId, helpId } = fieldLineIds(inputId, { error, help });
  return (
    <div className="min-w-0">
      <label className="block font-medium text-brand-dark text-sm" htmlFor={inputId}>
        <FieldLabel label={label} required={required} />
      </label>
      {help ? (
        <p className="mt-0.5 text-[length:var(--portal-meta-size)] text-brand-muted" id={helpId}>
          {help}
        </p>
      ) : null}
      <input
        aria-describedby={describedBy}
        aria-invalid={Boolean(error) || undefined}
        className="portal-file-input mt-2"
        disabled={isUploading}
        id={inputId}
        required={required}
        type="file"
        {...input}
      />
      {isUploading ? (
        <p className={`flex items-center gap-2 ${HELP_CLASS}`} role="status">
          <Loader2 aria-hidden="true" className="animate-spin" size={14} />
          Uploading…
        </p>
      ) : null}
      <FieldLines error={error} errorId={errorId} />
    </div>
  );
}

/** One file in a hairline list: its name, one line of facts, and its actions on the right. */
function FileRow({ children, meta, name }) {
  return (
    <li className="flex min-h-14 items-center justify-between gap-4 border-brand-border border-t py-2 first:border-t-0">
      <div className="min-w-0">
        <div className="font-medium text-brand-dark text-sm [overflow-wrap:anywhere]">{name}</div>
        {meta ? (
          <div className="text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
            {meta}
          </div>
        ) : null}
      </div>
      <div className="flex shrink-0 gap-2">{children}</div>
    </li>
  );
}

function FinalizedProposalPdfPanel({
  proposalId,
  finalizedPdf,
  canSend,
  generateFinalizedPdfUploadUrl,
  attachFinalizedPdf,
  getFinalizedPdfUrl,
  removeFinalizedPdf,
}) {
  const toast = usePortalToast();
  const { confirm } = usePortalConfirm();
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const isPanelOpen = useFormStillOpen(proposalId || null);

  const handleUpload = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!(file && proposalId)) {
      return;
    }

    if (file.size > MAX_QUERY_ATTACHMENT_BYTES) {
      setUploadError(`${file.name} exceeds the 15 MB limit.`);
      return;
    }

    setIsUploading(true);
    setUploadError("");
    let nextUploadError = "";
    try {
      const uploadUrl = await generateFinalizedPdfUploadUrl({ proposalId });
      const uploadRes = await fetch(uploadUrl, {
        body: file,
        headers: { "Content-Type": file.type || "application/pdf" },
        method: "POST",
      });
      if (uploadRes.ok) {
        const { storageId } = await uploadRes.json();
        await attachFinalizedPdf({
          fileName: file.name,
          fileSize: file.size,
          mimeType: file.type || "application/pdf",
          proposalId,
          storageId,
        });
      } else {
        nextUploadError = `Unable to upload ${file.name}. Try again.`;
      }
    } catch (err) {
      nextUploadError = mapMutationError(err, "Upload failed. Try again.");
    }
    setUploadError(nextUploadError);
    // The upload goes on when the window is left or closed. Then only a notice can say that the upload failed.
    if (nextUploadError && !isPanelOpen(proposalId)) {
      toast.error(nextUploadError);
    }
    setIsUploading(false);
  };

  const handleRemove = async () => {
    await confirm({
      confirmLabel: "Remove",
      danger: true,
      message: "Remove the Proposal Doc?",
      onConfirm: async () => {
        await removeFinalizedPdf({ proposalId });
        toast.success("Proposal document removed.");
      },
      title: "Remove Proposal Doc",
    });
  };
  const handleView = () => {
    openFinalizedProposalPdf(proposalId, getFinalizedPdfUrl).catch((err) => {
      toast.error(mapMutationError(err, "Unable to open file."));
    });
  };

  return (
    <div className="space-y-4">
      <p className="text-brand-muted text-sm">
        Upload the Proposal Doc here. Sales can download it from Queries or Proposals.
      </p>
      {canSend ? (
        <FileField
          accept=".pdf,application/pdf"
          error={uploadError}
          help="PDF only, up to 15 MB."
          inputId="finalized-proposal-pdf-upload"
          isUploading={isUploading}
          label={finalizedPdf ? "Replace Proposal Doc" : "Upload Proposal Doc"}
          onChange={handleUpload}
        />
      ) : null}

      {finalizedPdf ? (
        <ul>
          <FileRow
            meta={finalizedPdf.uploadedAt ? `Uploaded ${formatDate(finalizedPdf.uploadedAt)}` : ""}
            name={finalizedPdf.fileName}
          >
            <Button className="portal-small-btn" onClick={handleView} type="button">
              View
            </Button>
            {canSend ? (
              <Button className="portal-danger-btn" onClick={handleRemove} type="button">
                Remove
              </Button>
            ) : null}
          </FileRow>
        </ul>
      ) : (
        <p className="text-brand-muted text-sm">No Proposal Doc uploaded yet.</p>
      )}
    </div>
  );
}

function PendingFileRow({ file, files, onChange }) {
  const removeFile = () =>
    onChange(
      files.filter(
        (entry) =>
          !(
            entry.name === file.name &&
            entry.size === file.size &&
            entry.lastModified === file.lastModified
          )
      )
    );
  return (
    <FileRow meta={formatFileSize(file.size)} name={file.name}>
      <Button className="portal-danger-btn" onClick={removeFile} type="button">
        Remove
      </Button>
    </FileRow>
  );
}

function QueryFilePicker({ files, onChange, inputId }) {
  const handleFiles = (event) => {
    const picked = Array.from(event.target.files || []);
    if (!picked.length) {
      return;
    }
    onChange([...files, ...picked]);
    event.target.value = "";
  };
  return (
    <div className="min-w-0">
      <FileField
        accept={QUERY_ATTACHMENT_ACCEPT}
        help="PDF, Office documents, images, or text files up to 15 MB each."
        inputId={inputId}
        label="Attachments"
        multiple
        onChange={handleFiles}
      />
      {files.length > 0 && (
        <ul className="mt-2">
          {files.map((file) => (
            <PendingFileRow
              file={file}
              files={files}
              key={`${file.name}-${file.size}-${file.lastModified}`}
              onChange={onChange}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function AttachedFileRow({ attachmentKind, canManage, file, getQueryAttachmentUrl, onRemove }) {
  const toast = usePortalToast();
  const viewFile = () => {
    openQueryAttachment(file.id, getQueryAttachmentUrl, attachmentKind).catch((err) => {
      toast.error(mapMutationError(err, "Unable to open file."));
    });
  };
  const removeFile = () => onRemove(file);
  return (
    <FileRow
      meta={`${formatFileSize(file.fileSize)} · ${formatDate(file.createdAt)}`}
      name={file.fileName}
    >
      <Button className="portal-small-btn" onClick={viewFile} type="button">
        View
      </Button>
      {canManage ? (
        <Button className="portal-danger-btn" onClick={removeFile} type="button">
          Remove
        </Button>
      ) : null}
    </FileRow>
  );
}

function QueryAttachmentsPanel({
  queryId,
  entityId,
  idField = "queryId",
  attachments,
  canManage,
  uploadLabel = "Upload Reference Itinerary",
  generateQueryUploadUrl,
  attachQueryFile,
  getQueryAttachmentUrl,
  isLoadingMore = false,
  attachmentKind = "query",
  onLoadMore,
  removeQueryAttachment,
  showLoadMore = false,
}) {
  const toast = usePortalToast();
  const { confirm } = usePortalConfirm();
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const targetId = entityId || queryId;
  const isPanelOpen = useFormStillOpen(targetId || null);

  const handleUpload = async (event) => {
    const picked = Array.from(event.target.files || []);
    event.target.value = "";
    if (!(picked.length && targetId)) {
      return;
    }

    setIsUploading(true);
    setUploadError("");
    try {
      await uploadEntityFiles({
        attachFile: attachQueryFile,
        entityId: targetId,
        files: picked,
        generateUploadUrl: generateQueryUploadUrl,
        idField,
      });
    } catch (err) {
      const message = mapMutationError(err, "Upload failed. Try again.");
      setUploadError(message);
      // The upload goes on when the window is left or closed. Then only a notice can say that it failed.
      if (!isPanelOpen(targetId)) {
        toast.error(message);
      }
    }
    setIsUploading(false);
  };

  const handleRemove = async (attachment) => {
    await confirm({
      confirmLabel: "Remove",
      danger: true,
      message: `Remove ${attachment.fileName}?`,
      onConfirm: async () => {
        await removeQueryAttachment({ attachmentId: attachment.id });
        toast.success("File removed.");
      },
      title: "Remove file",
    });
  };

  return (
    <div className="space-y-4">
      {canManage ? (
        <FileField
          accept={QUERY_ATTACHMENT_ACCEPT}
          error={uploadError}
          inputId="query-attachment-upload"
          isUploading={isUploading}
          label={uploadLabel}
          multiple
          onChange={handleUpload}
        />
      ) : null}

      {attachments.length === 0 ? (
        <p className="text-brand-muted text-sm">No files attached yet.</p>
      ) : (
        <ul>
          {attachments.map((file) => (
            <AttachedFileRow
              attachmentKind={attachmentKind}
              canManage={canManage}
              file={file}
              getQueryAttachmentUrl={getQueryAttachmentUrl}
              key={file.id}
              onRemove={handleRemove}
            />
          ))}
        </ul>
      )}
      {showLoadMore ? (
        <Button
          className="portal-small-btn"
          disabled={isLoadingMore}
          onClick={onLoadMore}
          type="button"
        >
          {isLoadingMore ? "Loading…" : "Load more files"}
        </Button>
      ) : null}
    </div>
  );
}

export {
  ContractingCostFields,
  FileField,
  FileRow,
  FinalizedProposalPdfPanel,
  FormFact,
  FormNote,
  formatDate,
  formatFileSize,
  formatNotesPreview,
  Input,
  isQueryConfirmed,
  LifecycleDates,
  MAX_QUERY_NOTES_WORDS,
  MultiSelect,
  proposalCostPerPax,
  QueryAttachmentsPanel,
  QueryFilePicker,
  Select,
  Textarea,
};
