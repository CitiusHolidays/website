// biome-ignore-all lint/performance/noJsxPropsBind: editor handlers intentionally close over the selected files and upload draft.

"use client";

import {
  COMMERCIAL_FILE_MIME_PREFIXES,
  isAllowedAttachmentMimeType,
} from "@convex/crm/fileValidation";
import { useAction } from "convex/react";
import { anyApi } from "convex/server";
import { type ChangeEvent, useId, useState } from "react";
import { usePortalConfirm } from "@/components/portal/PortalConfirmDialog";
import {
  FileField,
  FileRow,
  formatFileSize,
  Input,
  Select,
} from "@/components/portal/PortalModalForm";
import { usePortalToast } from "@/components/portal/PortalToast";
import { useReportUnsavedChanges } from "@/components/portal/PortalUnsavedChanges";
import { SavingFields } from "@/components/portal/SavingFields";
import { Button } from "@/components/ui/application-button";
import { formatCount } from "@/lib/countMessage";
import { mapMutationError } from "@/lib/portal/runMutation";
import { hasOwnKey } from "../../../../lib/runtimeValues";
import type {
  CommercialFileCategory,
  CommercialFileSourceOption,
  CommercialFileTeamArea,
} from "./commercialFilesModalState";

const FILE_ACCEPT = ".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.jpg,.jpeg,.png,.webp,.gif";
const MAX_FILE_BYTES = 15 * 1024 * 1024;
const MIME_BY_EXTENSION = {
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".gif": "image/gif",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".ppt": "application/vnd.ms-powerpoint",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".txt": "text/plain",
  ".webp": "image/webp",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
} satisfies Record<string, string>;

function mimeTypeForFile(file: File) {
  if (file.type) {
    return file.type;
  }
  const extension = `.${file.name.split(".").pop()?.toLowerCase() || ""}`;
  return hasOwnKey(MIME_BY_EXTENSION, extension)
    ? MIME_BY_EXTENSION[extension]
    : "application/octet-stream";
}

async function runCommercialUploads(
  files: File[],
  uploadOne: (file: File) => Promise<void>,
  onUploaded: (file: File) => void,
  onSuccess: () => void,
  onSettled: () => void
) {
  try {
    for (const file of files) {
      // biome-ignore lint/performance/noAwaitInLoops: preserve ordered uploads and stop after the first failed file.
      await uploadOne(file);
      // Dequeue each stored file at once, so a later failure leaves only what still needs
      // uploading and a retry cannot store an earlier file twice.
      onUploaded(file);
    }
    onSuccess();
    return "";
  } catch (uploadError) {
    return mapMutationError(uploadError, "Upload failed.");
  } finally {
    onSettled();
  }
}

interface UploadChoice {
  label: string;
  onChange: (value: string) => void;
  options: { label: string; value: string }[];
  value: string;
}

export function CommercialFileUploadEditor({
  destination,
  onUploadingChange,
  proposalDocAllowed,
  selectedSource,
  selectedTeamArea,
  sourceChoice,
  teamChoice,
}: {
  /** The record and team area the files go to, in words. */
  destination: string;
  /** The window around the form stays open while this is true. */
  onUploadingChange: (uploading: boolean) => void;
  proposalDocAllowed: boolean;
  selectedSource: CommercialFileSourceOption;
  selectedTeamArea: CommercialFileTeamArea;
  sourceChoice: UploadChoice;
  teamChoice: UploadChoice;
}) {
  const toast = usePortalToast();
  const { confirm } = usePortalConfirm();
  const fileInputId = useId();
  const noteInputId = useId();
  const generateUploadUrl = useAction(anyApi.crm.commercialFileActions.generateUploadUrl);
  const uploadFile = useAction(anyApi.crm.commercialFileActions.uploadFile);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [note, setNote] = useState("");
  const [chosenCategory, setChosenCategory] = useState<CommercialFileCategory>("workingFile");
  const uploadCategory = proposalDocAllowed ? chosenCategory : "workingFile";
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useReportUnsavedChanges(!busy && (pendingFiles.length > 0 || Boolean(note.trim())));

  const handleFilesSelected = (files: File[]) => {
    const invalid = files.find((file) => file.size > MAX_FILE_BYTES);
    if (invalid) {
      setError(`${invalid.name} exceeds the 15 MB limit.`);
      return;
    }
    // The picker's `accept` list is only a hint; a dropped or "All files" choice can be anything.
    const disallowed = files.find(
      (file) => !isAllowedAttachmentMimeType(mimeTypeForFile(file), COMMERCIAL_FILE_MIME_PREFIXES)
    );
    if (disallowed) {
      setError(
        `${disallowed.name} is not an allowed file type. Use PDF, Word, Excel, PowerPoint, images, or plain text.`
      );
      return;
    }
    if (uploadCategory === "proposalDoc") {
      const invalidPdf = files.find(
        (file) =>
          !(
            (file.type || "").toLowerCase().startsWith("application/pdf") ||
            file.name.toLowerCase().endsWith(".pdf")
          )
      );
      if (invalidPdf) {
        setError("Proposal Docs must be PDF files.");
        return;
      }
      setPendingFiles(files.slice(0, 1));
    } else {
      setPendingFiles((previous) => [...previous, ...files]);
    }
    setError("");
  };

  const handleUpload = async () => {
    if (pendingFiles.length === 0) {
      setError("Choose a file first.");
      return;
    }
    setBusy(true);
    onUploadingChange(true);
    setError("");
    const uploadError = await runCommercialUploads(
      pendingFiles,
      async (file) => {
        const { uploadToken, uploadUrl } = await generateUploadUrl({
          category: uploadCategory,
          sourceId: selectedSource.id,
          sourceType: selectedSource.sourceType,
          teamArea: selectedTeamArea,
        });
        const mimeType = mimeTypeForFile(file);
        const response = await fetch(uploadUrl, {
          body: file,
          headers: { "Content-Type": mimeType },
          method: "POST",
        });
        if (!response.ok) {
          throw new Error(`Unable to upload ${file.name}. Try again.`);
        }
        const { storageId } = await response.json();
        await uploadFile({
          category: uploadCategory,
          fileName: file.name,
          fileSize: file.size,
          mimeType,
          note: note.trim() || undefined,
          sourceId: selectedSource.id,
          sourceType: selectedSource.sourceType,
          storageId,
          teamArea: selectedTeamArea,
          uploadToken,
        });
      },
      (uploaded) => setPendingFiles((queued) => queued.filter((file) => file !== uploaded)),
      () => {
        toast.success(
          `${pendingFiles.length} file${pendingFiles.length === 1 ? "" : "s"} uploaded.`
        );
        setNote("");
      },
      () => {
        setBusy(false);
        onUploadingChange(false);
      }
    );
    if (uploadError) {
      setError(uploadError);
    }
  };

  /** Files are chosen for one place and kind, so another place or kind starts without them. */
  const changeChoice = async ({ label, onChange, value }: UploadChoice, next: string) => {
    if (next === value) {
      return;
    }
    if (pendingFiles.length > 0) {
      const files = formatCount(pendingFiles.length, "chosen file");
      const discard = await confirm({
        cancelLabel: "Keep files",
        confirmLabel: "Discard files",
        losesWork: true,
        message: `Changing the ${label.toLowerCase()} clears ${files} not uploaded yet.`,
        title: "Discard chosen files?",
      });
      if (!discard) {
        return;
      }
    }
    setPendingFiles([]);
    setError("");
    onChange(next);
  };
  const categoryChoice: UploadChoice = {
    label: "Upload category",
    onChange: (value) => setChosenCategory(value === "proposalDoc" ? value : "workingFile"),
    options: [
      { label: "Working File", value: "workingFile" },
      ...(proposalDocAllowed ? [{ label: "Proposal Doc (PDF)", value: "proposalDoc" }] : []),
    ],
    value: uploadCategory,
  };

  return (
    <>
      <SavingFields saving={busy}>
        {[sourceChoice, teamChoice, categoryChoice].map((choice) => (
          <Select
            key={choice.label}
            label={choice.label}
            onChange={(value: string) => changeChoice(choice, value)}
            options={choice.options}
            value={choice.value}
          />
        ))}
        <Input
          id={noteInputId}
          label="Upload note (optional)"
          onChange={setNote}
          placeholder="Optional note or description"
          value={note}
        />
        <div className="col-span-full min-w-0">
          <FileField
            accept={uploadCategory === "proposalDoc" ? ".pdf,application/pdf" : FILE_ACCEPT}
            // The input is emptied after each choice; its own "No file chosen" would contradict the list.
            className={`portal-file-input mt-2 ${pendingFiles.length > 0 ? "text-transparent!" : ""}`}
            help="Working Files accept PDF, Office documents, images, and text up to 15 MB each. Proposal Docs are PDF-only."
            inputId={fileInputId}
            label={uploadCategory === "workingFile" ? "Files" : "File"}
            multiple={uploadCategory === "workingFile"}
            onChange={(event: ChangeEvent<HTMLInputElement>) => {
              handleFilesSelected(Array.from(event.target.files || []));
              event.target.value = "";
            }}
          />
          {pendingFiles.length > 0 ? (
            <ul className="mt-2">
              {pendingFiles.map((file) => (
                <FileRow
                  key={`${file.name}-${file.lastModified}`}
                  meta={formatFileSize(file.size)}
                  name={file.name}
                >
                  {null}
                </FileRow>
              ))}
            </ul>
          ) : null}
        </div>
      </SavingFields>
      {error ? (
        <div className="portal-form-alert col-span-full" role="alert">
          {error}
        </div>
      ) : null}
      <div className="col-span-full flex flex-wrap items-center justify-end gap-x-4 gap-y-3">
        {pendingFiles.length > 0 ? (
          <p className="mr-auto min-w-0 text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
            {formatCount(pendingFiles.length, "file")} ready to add to {destination}
          </p>
        ) : null}
        <div className="flex gap-2 max-sm:grid max-sm:w-full max-sm:grid-cols-2">
          <Button
            className="portal-outline-btn disabled:opacity-60"
            disabled={busy || pendingFiles.length === 0}
            onClick={() => setPendingFiles([])}
            type="button"
          >
            Clear
          </Button>
          <Button
            className="portal-primary-btn disabled:opacity-60"
            disabled={busy || pendingFiles.length === 0}
            onClick={handleUpload}
            type="button"
          >
            {busy ? "Uploading…" : "Upload files"}
          </Button>
        </div>
      </div>
    </>
  );
}
