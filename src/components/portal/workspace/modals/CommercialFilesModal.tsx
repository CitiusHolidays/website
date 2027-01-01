// biome-ignore-all lint/performance/noJsxPropsBind: modal handlers intentionally close over the active row and filter state.

"use client";

import { api } from "@convex/_generated/api";
import { useMutation } from "convex/react";
import { FileText, Paperclip, Plus, X } from "lucide-react";
import { useId, useReducer, useRef, useState } from "react";
import { useDialogPresence } from "@/components/portal/dialogPresence";
import { EntityModalFieldSection } from "@/components/portal/entityModal/EntityModalFieldSection";
import { usePortalConfirm, usePortalConfirmActive } from "@/components/portal/PortalConfirmDialog";
import { PortalDialogContents } from "@/components/portal/PortalDialogPresence";
import { FormNote, formatDate, formatFileSize } from "@/components/portal/PortalModalForm";
import { PortalSearchField } from "@/components/portal/PortalSearchField";
import { usePortalToast } from "@/components/portal/PortalToast";
import {
  UnsavedChangesProvider,
  useReportUnsavedChanges,
  useUnsavedChangesGuard,
} from "@/components/portal/PortalUnsavedChanges";
import { useClashMutation } from "@/components/portal/useClashMutation";
import { useFormStillOpen } from "@/components/portal/useFormStillOpen";
import { Button } from "@/components/ui/application-button";
import { Checkbox } from "@/components/ui/application-checkbox";
import { ControlledDialog, ControlledDialogTitle } from "@/components/ui/application-dialog";
import { Input as StaffInput } from "@/components/ui/application-field";
import { inputVariants } from "@/components/ui/application-field-variants";
import { Select as StaffSelect } from "@/components/ui/application-select";
import { formatCount } from "@/lib/countMessage";
import { requestDocumentPreview } from "@/lib/portal/documentPreview";
import { ChangedMeanwhileError } from "@/lib/portal/recordChanges";
import { mapMutationError } from "@/lib/portal/runMutation";
import { useTrackedQuery as useQuery } from "@/lib/portal/trackedConvexSubscriptions";
import { PORTAL_Z } from "@/lib/portal/zIndex";
import { CommercialFileUploadEditor } from "./CommercialFileUploadEditor";
import {
  type CommercialFileCategory,
  type CommercialFileFilters,
  type CommercialFileSourceOption,
  type CommercialFileSourceType,
  type CommercialFileTeamArea,
  commercialFileFilterSignature,
  commercialFileListArgs,
  commercialFileRowsForPage,
  commercialFileSourceKey,
  createCommercialFileViewReducer,
  createCommercialFileViewState,
  resolveCommercialFileUploadSelection,
} from "./commercialFilesModalState";

const EMPTY_FORM = {};
const FILTER_CLASS = `${inputVariants({ surface: "staff" })} portal-field`;
const TEAM_AREA_OPTIONS: Array<{ label: string; value: CommercialFileTeamArea }> = [
  { label: "Sales", value: "sales" },
  { label: "Contracting", value: "contracting" },
  { label: "Ticketing", value: "ticketing" },
  { label: "Accounts", value: "accounts" },
  { label: "Operations", value: "operations" },
  { label: "Tour Manager", value: "tourManager" },
];

function teamAreaLabel(teamArea: string) {
  return TEAM_AREA_OPTIONS.find((option) => option.value === teamArea)?.label ?? teamArea;
}

interface FormState {
  entityId?: string;
  entryPoint?: CommercialFileSourceType;
  jobCardId?: string;
  proposalId?: string;
  queryId?: string;
}

interface CommercialFileRow {
  attachmentId: string;
  canDelete: boolean;
  canEditNote: boolean;
  canRestore: boolean;
  canRestoreHistory: boolean;
  category: CommercialFileCategory;
  createdAt: number;
  createdBy: string;
  deletedAt?: number;
  fileKind: "attachment" | "proposalDoc";
  fileName: string;
  fileSize: number;
  id: string;
  lifecycle: "active" | "history" | "deleted";
  mimeType: string;
  note?: string;
  readOnly: boolean;
  sourceCode: string;
  sourceId: string;
  sourceLabel: string;
  sourceType: CommercialFileSourceType;
  teamArea: CommercialFileTeamArea;
  teamLabel: string;
  uploaderTeam: string;
}

function sourceIdForForm(form: FormState) {
  return String(form.entityId || form.queryId || form.proposalId || form.jobCardId || "");
}

function sourceTypeForForm(form: FormState): CommercialFileSourceType {
  if (form.entryPoint === "proposal" || form.proposalId) {
    return "proposal";
  }
  if (form.entryPoint === "jobCard" || form.jobCardId) {
    return "jobCard";
  }
  return "query";
}

function formatLifecycle(row: CommercialFileRow) {
  if (row.lifecycle === "deleted") {
    return row.deletedAt ? `Deleted ${formatDate(row.deletedAt)}` : "Recoverable deletion";
  }
  if (row.lifecycle === "history") {
    return "Proposal Doc history";
  }
  return `Uploaded ${formatDate(row.createdAt)}`;
}

function commercialFileUrl(fileId: string) {
  let url = `/api/portal/files/commercial/${encodeURIComponent(fileId)}`;
  if (fileId.startsWith("legacy-query:")) {
    url = `/api/portal/files/query/${encodeURIComponent(fileId.slice("legacy-query:".length))}`;
  } else if (fileId.startsWith("legacy-proposal:")) {
    url = `/api/portal/files/proposal/${encodeURIComponent(fileId.slice("legacy-proposal:".length))}`;
  } else if (fileId.startsWith("legacy-proposal-doc:")) {
    url = `/api/portal/files/proposal-finalized/${encodeURIComponent(fileId.slice("legacy-proposal-doc:".length))}`;
  }
  return url;
}

function openFile(row: CommercialFileRow, navigationRows: CommercialFileRow[]) {
  const currentIndex = navigationRows.findIndex((candidate) => candidate.id === row.id);
  requestDocumentPreview({
    fileName: row.fileName,
    mimeType: row.mimeType,
    navigation: {
      currentIndex,
      items: navigationRows.map((candidate) => ({
        fileName: candidate.fileName,
        mimeType: candidate.mimeType,
        sourceUrl: commercialFileUrl(candidate.id),
      })),
    },
    sourceUrl: commercialFileUrl(row.id),
  });
}

function CommercialFileUploadPanel({
  entityId,
  entryPoint,
  onUploadingChange,
  sourceOptions,
}: {
  entityId: string;
  entryPoint: CommercialFileSourceType;
  onUploadingChange: (uploading: boolean) => void;
  sourceOptions: CommercialFileSourceOption[];
}) {
  const [requestedSourceKey, setRequestedSourceKey] = useState("");
  const [requestedTeamArea, setRequestedTeamArea] = useState<CommercialFileTeamArea | "">("");
  const selection = resolveCommercialFileUploadSelection({
    entityId,
    entryPoint,
    requestedSourceKey,
    requestedTeamArea,
    sourceOptions,
  });

  const chooseTeamArea = (value: string) => {
    const teamArea = selection.source.teamAreas.find((area) => area === value);
    if (teamArea) {
      setRequestedTeamArea(teamArea);
    }
  };

  return (
    <EntityModalFieldSection
      description="Files go to one team's area on one record."
      title="Add files"
    >
      <CommercialFileUploadEditor
        destination={`${selection.source.label}, ${teamAreaLabel(selection.teamArea)}`}
        onUploadingChange={onUploadingChange}
        proposalDocAllowed={selection.proposalDocAllowed}
        selectedSource={selection.source}
        selectedTeamArea={selection.teamArea}
        sourceChoice={{
          label: "Upload source",
          onChange: setRequestedSourceKey,
          options: sourceOptions.map((source) => ({
            label: source.label,
            value: commercialFileSourceKey(source),
          })),
          value: selection.sourceKey,
        }}
        teamChoice={{
          label: "Upload team area",
          onChange: chooseTeamArea,
          options: selection.source.teamAreas.map((area) => ({
            label: teamAreaLabel(area),
            value: area,
          })),
          value: selection.teamArea,
        }}
      />
    </EntityModalFieldSection>
  );
}

function CommercialFileNoteEditor({
  onClose,
  row,
}: {
  onClose: () => void;
  row: CommercialFileRow;
}) {
  const toast = usePortalToast();
  const updateNote = useClashMutation(api.crm.commercialFiles.updateNote);
  const [note, setNote] = useState(row.note || "");
  const [opened, setOpened] = useState(note);
  const [problem, setProblem] = useState("");
  const isEditorOpen = useFormStillOpen(row.id);
  useReportUnsavedChanges(note !== opened);

  const handleSave = async () => {
    if (note === opened) {
      onClose();
      return;
    }
    setProblem("");
    try {
      await updateNote({ fileId: row.id, note, seen: { note: opened } });
      toast.success("File note updated.");
      onClose();
    } catch (noteError) {
      if (noteError instanceof ChangedMeanwhileError) {
        setOpened(String(noteError.now.note ?? ""));
      }
      const message = mapMutationError(noteError, "Unable to update note.");
      if (isEditorOpen(row.id)) {
        setProblem(message);
      } else {
        toast.error(message);
      }
    }
  };

  return (
    <div className="mt-2 flex flex-wrap gap-2">
      <StaffInput
        aria-label={`Edit note for ${row.fileName}`}
        className="portal-field min-w-56 flex-1"
        onChange={(event) => setNote(event.target.value)}
        value={note}
      />
      <Button className="portal-small-btn" onClick={handleSave} type="button">
        Save note
      </Button>
      <Button className="portal-outline-btn" onClick={onClose} type="button">
        Cancel
      </Button>
      {problem ? (
        <p className="basis-full text-portal-danger text-sm" role="alert">
          {problem}
        </p>
      ) : null}
    </div>
  );
}

function CommercialFileRowCard({
  onDelete,
  onRestore,
  navigationRows,
  row,
}: {
  onDelete: (row: CommercialFileRow) => Promise<boolean>;
  onRestore: (row: CommercialFileRow) => Promise<void>;
  navigationRows: CommercialFileRow[];
  row: CommercialFileRow;
}) {
  const [editing, setEditing] = useState(false);
  const handleDeleteClick = () => onDelete(row);
  const handleRestoreClick = () => onRestore(row);

  const FileIcon = row.fileKind === "proposalDoc" ? FileText : Paperclip;

  return (
    <li className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 border-brand-border border-t py-3 first:border-t-0">
      <div className="flex min-w-0 flex-1 basis-80 items-start gap-3 max-sm:basis-full">
        <FileIcon aria-hidden="true" className="mt-0.5 shrink-0 text-brand-muted" size={16} />
        <div className="min-w-0 flex-1 text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
          <div className="break-words font-medium text-brand-dark text-sm">{row.fileName}</div>
          <div className="mt-0.5">
            {row.category === "proposalDoc" ? "Proposal Doc" : "Working File"} · {row.teamLabel}
            {" · "}
            {formatFileSize(row.fileSize)} ·{" "}
            <span
              className={row.lifecycle === "deleted" ? "font-medium text-portal-attention" : ""}
            >
              {formatLifecycle(row)}
            </span>
          </div>
          <div>
            Uploaded by {row.uploaderTeam} - {row.createdBy}
          </div>
          {editing ? (
            <CommercialFileNoteEditor onClose={() => setEditing(false)} row={row} />
          ) : null}
          {!editing && row.note ? (
            <div className="mt-1 whitespace-pre-wrap text-brand-dark text-sm">{row.note}</div>
          ) : null}
        </div>
      </div>
      <div className="flex flex-wrap gap-2 max-sm:pl-7">
        {row.lifecycle === "deleted" ? null : (
          <Button
            aria-label={`View ${row.fileName}`}
            className="portal-small-btn"
            onClick={() => openFile(row, navigationRows)}
            type="button"
          >
            View
          </Button>
        )}
        {row.canEditNote && !editing ? (
          <Button
            aria-label={`Edit note for ${row.fileName}`}
            className="portal-small-btn"
            onClick={() => setEditing(true)}
            type="button"
          >
            Note
          </Button>
        ) : null}
        {row.canDelete ? (
          <Button
            aria-label={`Delete ${row.fileName}`}
            className="portal-danger-btn"
            onClick={handleDeleteClick}
            type="button"
          >
            Delete
          </Button>
        ) : null}
        {row.canRestore || row.canRestoreHistory ? (
          <Button className="portal-small-btn" onClick={handleRestoreClick} type="button">
            {row.lifecycle === "history" ? "Restore version" : "Restore"}
          </Button>
        ) : null}
      </div>
    </li>
  );
}

interface CommercialFilesModalProps {
  close: () => void;
  form?: FormState;
  modal: string | null;
}

interface CommercialFileGroup {
  items: CommercialFileRow[];
  key: string;
  label: string;
}

function CommercialFileFiltersBar({
  allSourceOptions,
  filters,
  onFilterChange,
}: {
  allSourceOptions: CommercialFileSourceOption[];
  filters: CommercialFileFilters;
  onFilterChange: (
    name: keyof CommercialFileFilters,
    value: CommercialFileFilters[keyof CommercialFileFilters]
  ) => void;
}) {
  return (
    <div className="grid grid-cols-2 items-center gap-3 md:grid-cols-[1fr_1fr_1fr_auto]">
      <div className="col-span-full">
        <PortalSearchField
          id="commercial-files-search"
          label="Search Commercial Files"
          onChange={(event) => onFilterChange("search", event.target.value)}
          placeholder="Search files, notes, teams, or sources"
          value={filters.search}
        />
      </div>
      <StaffSelect
        aria-label="File category"
        className={FILTER_CLASS}
        onValueChange={(value) => onFilterChange("category", value)}
        options={[
          { label: "All categories", value: "" },
          { label: "Working File", value: "workingFile" },
          { label: "Proposal Doc", value: "proposalDoc" },
        ]}
        value={filters.category}
      />
      <StaffSelect
        aria-label="Team area"
        className={FILTER_CLASS}
        onValueChange={(value) => onFilterChange("teamArea", value)}
        options={[{ label: "All teams", value: "" }, ...TEAM_AREA_OPTIONS]}
        value={filters.teamArea}
      />
      <StaffSelect
        aria-label="File source"
        className={FILTER_CLASS}
        onValueChange={(value) => onFilterChange("sourceFilter", value)}
        options={[
          { label: "All sources", value: "" },
          ...allSourceOptions.map((source) => ({
            label: source.label,
            value: commercialFileSourceKey(source),
          })),
        ]}
        value={filters.sourceFilter}
      />
      <Checkbox
        aria-label="Recoverable deletions"
        checked={filters.showDeleted}
        className="portal-form-option"
        onCheckedChange={(value) => onFilterChange("showDeleted", value)}
      >
        Recoverable deletions
      </Checkbox>
    </div>
  );
}

function CommercialFileResults({
  groups,
  loaded,
  nextCursor,
  onDelete,
  onLoadMore,
  onRestore,
  rows,
}: {
  groups: CommercialFileGroup[];
  loaded: boolean;
  nextCursor?: string | null;
  onDelete: (row: CommercialFileRow) => Promise<boolean>;
  onLoadMore: () => void;
  onRestore: (row: CommercialFileRow) => Promise<void>;
  rows: CommercialFileRow[];
}) {
  if (!loaded) {
    return (
      <p className="py-8 text-center text-brand-muted text-sm" role="status">
        Loading Commercial Files…
      </p>
    );
  }
  if (rows.length === 0) {
    return (
      <p className="py-8 text-center text-brand-muted text-sm">
        No Commercial Files match this view yet.
      </p>
    );
  }
  const navigationRows = rows.filter((candidate) => candidate.lifecycle !== "deleted");
  return (
    <>
      <div className="space-y-6">
        {groups.map((group) => (
          <section key={group.key}>
            <h3 className="border-brand-border border-b pb-2 font-heading font-semibold text-base text-brand-dark">
              {group.label}
            </h3>
            <ul>
              {group.items.map((row) => (
                <CommercialFileRowCard
                  key={row.id}
                  navigationRows={navigationRows}
                  onDelete={onDelete}
                  onRestore={onRestore}
                  row={row}
                />
              ))}
            </ul>
          </section>
        ))}
      </div>
      {nextCursor ? (
        <Button className="portal-outline-btn mt-4 w-full" onClick={onLoadMore} type="button">
          Load more files
        </Button>
      ) : null}
    </>
  );
}

function groupCommercialFileRows(rows: CommercialFileRow[]): CommercialFileGroup[] {
  const groups = new Map<string, CommercialFileRow[]>();
  for (const row of rows) {
    const key = `${row.teamArea}:${row.sourceType}:${row.sourceId}`;
    groups.set(key, [...(groups.get(key) || []), row]);
  }
  return Array.from(groups.entries()).map(([key, items]) => ({
    items,
    key,
    label: `${items[0].teamLabel} · ${items[0].sourceLabel}`,
  }));
}

/**
 * Files first, with adding behind one button. The upload form stays mounted while it is closed, so a
 * chosen file is neither lost nor forgotten when the dialog closes.
 */
function CommercialFileUploadArea({
  entityId,
  entryPoint,
  onUploadingChange,
  sourceOptions,
}: {
  entityId: string;
  entryPoint: CommercialFileSourceType;
  onUploadingChange: (uploading: boolean) => void;
  sourceOptions: CommercialFileSourceOption[];
}) {
  const [adding, setAdding] = useState(false);
  const panelId = useId();
  if (sourceOptions.length === 0) {
    return (
      <FormNote>
        You have read-only access to the linked sources. Files can still be viewed or downloaded
        below.
      </FormNote>
    );
  }
  return (
    <div>
      <Button
        aria-controls={panelId}
        aria-expanded={adding}
        className={adding ? "portal-outline-btn" : "portal-primary-btn"}
        onClick={() => setAdding((value) => !value)}
        type="button"
      >
        {adding ? null : <Plus aria-hidden="true" size={16} />}
        {adding ? "Hide upload" : "Add files"}
      </Button>
      <div className="mt-5 border-brand-border border-b pb-6" hidden={!adding} id={panelId}>
        <CommercialFileUploadPanel
          entityId={entityId}
          entryPoint={entryPoint}
          key={`${entryPoint}:${entityId}`}
          onUploadingChange={onUploadingChange}
          sourceOptions={sourceOptions}
        />
      </div>
    </div>
  );
}

function CommercialFilesFooter({
  close,
  total,
  uploading,
}: {
  close: () => void;
  total?: number;
  uploading: boolean;
}) {
  return (
    <div className="flex shrink-0 items-center justify-between gap-3 border-brand-border border-t bg-white px-6 py-3 text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums max-sm:px-4 max-sm:pb-[max(0.75rem,var(--safe-area-inset-bottom))]">
      <span>{formatCount(total ?? 0, "file")} in this view</span>
      <Button
        className="portal-outline-btn disabled:opacity-60"
        disabled={uploading}
        onClick={close}
        type="button"
      >
        Done
      </Button>
    </div>
  );
}

function CommercialFilesModalInstance({
  close,
  form = EMPTY_FORM,
  modal,
}: CommercialFilesModalProps) {
  const { gone, leaving } = useDialogPresence();
  const open = modal === "commercialFiles" && !leaving;
  const toast = usePortalToast();
  const { confirm } = usePortalConfirm();
  const confirmActive = usePortalConfirmActive();
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  // Nothing closes while files are on their way: a file that fails must have a place to say so.
  const [uploading, setUploading] = useState(false);
  const { allowClose, report, requestClose } = useUnsavedChangesGuard({
    busy: () => uploading,
    close,
    open,
    popupRef,
  });
  const entryPoint = sourceTypeForForm(form);
  const entityId = sourceIdForForm(form);
  const [view, dispatchView] = useReducer(
    createCommercialFileViewReducer<CommercialFileRow>(entryPoint, entityId),
    createCommercialFileViewState<CommercialFileRow>(entryPoint, entityId)
  );
  const { filters, pager } = view;
  const { showDeleted } = filters;
  const queryArgs = commercialFileListArgs({
    cursor: pager.cursor,
    entityId,
    entryPoint,
    filters,
    open,
  });
  const result = useQuery(api.crm.commercialFiles.listForEntryPoint, queryArgs);
  const deleteFile = useMutation(api.crm.commercialFiles.deleteFile);
  const restoreFile = useMutation(api.crm.commercialFiles.restoreFile);
  const restoreProposalHistory = useMutation(api.crm.commercialFiles.restoreProposalHistory);

  const filterSignature = commercialFileFilterSignature(filters, entryPoint, entityId);
  const rows = commercialFileRowsForPage(pager, filterSignature, result?.items ?? []);
  const sourceOptions = result?.writableSources ?? [];
  const allSourceOptions = result?.sourceOptions ?? [];

  const groupedRows = groupCommercialFileRows(rows);
  const handleFilterChange = (
    name: keyof CommercialFileFilters,
    value: CommercialFileFilters[keyof CommercialFileFilters]
  ) => dispatchView({ name, type: "setFilter", value });
  const handleLoadMore = () => {
    if (!result?.nextCursor) {
      return;
    }
    dispatchView({
      cursor: result.nextCursor,
      rows,
      signature: filterSignature,
      type: "loadMore",
    });
  };

  const handleDelete = (row: CommercialFileRow) =>
    confirm({
      confirmLabel: "Delete",
      danger: true,
      message: `${row.fileName} will be hidden and recoverable for 14 days.`,
      onConfirm: async () => {
        await deleteFile({ fileId: row.id });
        if (!showDeleted) {
          dispatchView({ id: row.id, type: "hideRow" });
        }
        toast.success("File moved to Recoverable Deletion.");
      },
      title: "Delete commercial file",
    });

  const handleRestore = async (row: CommercialFileRow) => {
    try {
      if (row.lifecycle === "history") {
        await restoreProposalHistory({ fileId: row.id });
      } else {
        await restoreFile({ fileId: row.id });
      }
      toast.success("File restored.");
    } catch (restoreError) {
      toast.error(mapMutationError(restoreError, "Unable to restore file."));
    }
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      close();
    }
  };

  return (
    <ControlledDialog
      allowClose={allowClose}
      backdropClassName="portal-dialog-scrim motion-reduce-spatial absolute inset-0 bg-[var(--portal-scrim)]"
      closeDisabled={open && (uploading || confirmActive)}
      initialFocus={closeButtonRef}
      modal={!confirmActive}
      onOpenChange={handleOpenChange}
      open={open}
      popupClassName="portal-shell portal-dialog motion-reduce-spatial relative flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden overscroll-contain rounded-xl border border-brand-border bg-white shadow-portal max-sm:fixed max-sm:inset-0 max-sm:h-[100dvh] max-sm:max-h-[100dvh] max-sm:max-w-none max-sm:rounded-none max-sm:border-0"
      popupRef={popupRef}
      triggerless
      viewportClassName={`fixed inset-0 ${PORTAL_Z.entityModal} grid place-items-center p-4 sm:p-6`}
    >
      <PortalDialogContents onGone={gone} open={open}>
        {open ? (
          <UnsavedChangesProvider report={report}>
            <div className="flex shrink-0 items-start justify-between gap-4 border-brand-border border-b py-4 pr-3 pl-6 max-sm:pr-2 max-sm:pl-4">
              <div className="min-w-0 pt-1">
                <ControlledDialogTitle className="font-heading font-semibold text-[length:var(--portal-page-title-size)] text-brand-dark leading-tight tracking-tight">
                  Commercial Files
                </ControlledDialogTitle>
                <p className="mt-1 text-[length:var(--portal-meta-size)] text-brand-muted">
                  Shared working files across this Query, Proposal, and Job Card chain.
                </p>
              </div>
              <Button
                aria-label="Close Commercial Files"
                className="portal-record-icon-btn"
                disabled={uploading}
                onClick={requestClose}
                ref={closeButtonRef}
                type="button"
              >
                <X aria-hidden="true" size={18} />
              </Button>
            </div>
            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain p-6 [scrollbar-gutter:stable] max-sm:px-4 max-sm:py-5">
              <CommercialFileUploadArea
                entityId={entityId}
                entryPoint={entryPoint}
                onUploadingChange={setUploading}
                sourceOptions={sourceOptions}
              />
              <CommercialFileFiltersBar
                allSourceOptions={allSourceOptions}
                filters={filters}
                onFilterChange={handleFilterChange}
              />
              <CommercialFileResults
                groups={groupedRows}
                loaded={result !== undefined}
                nextCursor={result?.nextCursor}
                onDelete={handleDelete}
                onLoadMore={handleLoadMore}
                onRestore={handleRestore}
                rows={rows}
              />
            </div>
            <CommercialFilesFooter
              close={requestClose}
              total={result?.total}
              uploading={uploading}
            />
          </UnsavedChangesProvider>
        ) : null}
      </PortalDialogContents>
    </ControlledDialog>
  );
}

export function CommercialFilesModal(props: CommercialFilesModalProps) {
  const form = props.form ?? EMPTY_FORM;
  return (
    <CommercialFilesModalInstance
      {...props}
      key={`${sourceTypeForForm(form)}:${sourceIdForForm(form)}`}
    />
  );
}
