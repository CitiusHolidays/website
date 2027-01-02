"use client";

import {
  POST_TOUR_FEEDBACK_CATEGORIES,
  type postTourFeedbackValidator,
  type postTourJobValidator,
} from "@convex/lib/postTourFeedbackValidators";
import type { Infer } from "convex/values";
import { useReducedMotion } from "motion/react";
import Image from "next/image";
import { useState } from "react";
import { PortalForm } from "@/components/portal/PortalForm";
import { Input, Select, Textarea } from "@/components/portal/PortalModalForm";
import { useReportUnsavedChanges } from "@/components/portal/PortalUnsavedChanges";
import { useReportRecordBusy } from "@/components/portal/record/recordDrawerContext";
import { SavingFields } from "@/components/portal/SavingFields";
import { Button } from "@/components/ui/application-button";
import { formatDisplayDate } from "@/lib/formatDate";
import { ChangedMeanwhileError, startFromSaved } from "@/lib/portal/recordChanges";

export type FeedbackEntry = Infer<typeof postTourFeedbackValidator>;
export type FeedbackJob = Infer<typeof postTourJobValidator> & { canCompose: boolean };
export type FeedbackDraft = Pick<
  FeedbackEntry,
  "category" | "comment" | "vendorName" | "vendorRating"
>;

const CATEGORY_OPTIONS = POST_TOUR_FEEDBACK_CATEGORIES.map(({ label, value }) => ({
  label,
  value,
}));
const RATING_OPTIONS = [
  { label: "Not applicable / not rated", value: "" },
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((rating) => ({
    label: `${rating} / 10`,
    value: String(rating),
  })),
];

const emptyDraft: FeedbackDraft = {
  category: "overall",
  comment: "",
  vendorName: "",
  vendorRating: null,
};
const categoryLabels = new Map(
  POST_TOUR_FEEDBACK_CATEGORIES.map((item) => [item.value, item.label])
);

/** The stored thumbnail's longest edge; wider tiles load the sharper copy over it. */
const THUMBNAIL_EDGE = 640;

/** Device pixels the tile needs, read from the loaded thumbnail's rendered width. */
function needsSharperCopy(image: HTMLImageElement) {
  // Runs from the image's load event, so it's always in the browser.
  return image.clientWidth * (window.devicePixelRatio || 1) > THUMBNAIL_EDGE;
}

/**
 * A feedback photo tile for slow connections: a quiet placeholder holds the
 * space, the small thumbnail loads lazily, and only when the tile is wider than
 * the thumbnail (one photo across the panel, a phone, a 2x screen) does a
 * sharper copy load and fade in over it. If that copy fails, the thumbnail stays.
 */
export function FeedbackPhotoPreview({
  photo,
  category,
  basePath = "/api/portal/files/post-tour",
}: {
  basePath?: string;
  photo: { id: string; fileName: string };
  category: string;
}) {
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [thumbnailReady, setThumbnailReady] = useState(false);
  const [sharpCopy, setSharpCopy] = useState<"none" | "loading" | "ready">("none");
  const reducedMotion = useReducedMotion();
  const fail = () => setFailed(true);
  const retry = () => {
    setAttempt((current) => current + 1);
    setFailed(false);
    setThumbnailReady(false);
    setSharpCopy("none");
  };
  const thumbnailLoaded = (event: React.SyntheticEvent<HTMLImageElement>) => {
    setThumbnailReady(true);
    if (sharpCopy === "none" && needsSharperCopy(event.currentTarget)) {
      setSharpCopy("loading");
    }
  };
  const sharpLoaded = () => setSharpCopy("ready");
  const keepThumbnail = () => setSharpCopy("none");
  if (failed) {
    return (
      <div className="rounded-lg border border-brand-border p-3 text-[length:var(--portal-meta-size)] text-brand-muted">
        <p>Photo could not be loaded.</p>
        <Button className="mt-2" onClick={retry} type="button" variant="small">
          Retry photo
        </Button>
      </div>
    );
  }
  const photoPath = `${basePath}/${encodeURIComponent(photo.id)}`;
  const fade = reducedMotion ? "" : "transition-opacity duration-300 ease-out";
  return (
    <a
      className="block overflow-hidden rounded-lg border border-brand-border bg-white focus-visible:outline-2 focus-visible:outline-citius-blue"
      href={photoPath}
      rel="noopener noreferrer"
      target="_blank"
    >
      <span
        className={`relative block aspect-[4/3] w-full bg-brand-light ${
          thumbnailReady || reducedMotion ? "" : "animate-pulse"
        }`}
      >
        <Image
          alt={`${category}: ${photo.fileName}`}
          className={`absolute inset-0 h-full w-full object-cover ${fade} ${
            thumbnailReady ? "opacity-100" : "opacity-0"
          }`}
          decoding="async"
          height={300}
          key={attempt}
          loading="lazy"
          onError={fail}
          onLoad={thumbnailLoaded}
          src={`${photoPath}?inline=1&retry=${attempt}`}
          unoptimized
          width={400}
        />
        {sharpCopy === "none" ? null : (
          <Image
            alt=""
            aria-hidden="true"
            className={`absolute inset-0 h-full w-full object-cover ${fade} ${
              sharpCopy === "ready" ? "opacity-100" : "opacity-0"
            }`}
            decoding="async"
            height={1200}
            onError={keepThumbnail}
            onLoad={sharpLoaded}
            src={`${photoPath}?inline=1&size=display&retry=${attempt}`}
            unoptimized
            width={1600}
          />
        )}
      </span>
      <span className="block truncate px-3 py-2 text-[length:var(--portal-meta-size)] text-brand-muted">
        {photo.fileName}
      </span>
    </a>
  );
}

const isChanged = (draft: FeedbackDraft, opened: FeedbackDraft) =>
  draft.category !== opened.category ||
  draft.comment !== opened.comment ||
  draft.vendorName !== opened.vendorName ||
  draft.vendorRating !== opened.vendorRating;

function FeedbackForm({
  initial = emptyDraft,
  onCancel,
  onSave,
}: {
  initial?: FeedbackDraft;
  onCancel?: () => void;
  /** `opened` is the feedback as this person started from it. */
  onSave: (draft: FeedbackDraft, opened: FeedbackDraft) => Promise<void>;
}) {
  const [draft, setDraft] = useState(initial);
  const [opened, setOpened] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useReportUnsavedChanges(isChanged(draft, opened));
  useReportRecordBusy(saving);
  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) {
      return;
    }
    setSaving(true);
    setError("");
    try {
      await onSave(draft, opened);
      setDraft(emptyDraft);
      setOpened(emptyDraft);
    } catch (failure) {
      if (failure instanceof ChangedMeanwhileError) {
        const from = startFromSaved(draft, opened, failure.now);
        setDraft(from.draft);
        setOpened(from.opened);
        setError(failure.message);
      } else {
        setError("Feedback could not be saved. Your text is still here. Try again.");
      }
    }
    setSaving(false);
  };
  const setCategory = (value: string) => {
    const category = POST_TOUR_FEEDBACK_CATEGORIES.find((item) => item.value === value)?.value;
    if (category) {
      setDraft((current) => ({ ...current, category }));
    }
  };
  const setComment = (comment: string) => setDraft((current) => ({ ...current, comment }));
  const setVendor = (vendorName: string) => setDraft((current) => ({ ...current, vendorName }));
  const setRating = (value: string) =>
    setDraft((current) => ({ ...current, vendorRating: value ? Number(value) : null }));
  return (
    <PortalForm onSubmit={save} saving="heldInside">
      <SavingFields className="grid min-w-0 gap-5 sm:grid-cols-2" saving={saving}>
        <div className="sm:col-span-2 sm:max-w-sm">
          <Select
            label="Feedback category"
            onChange={setCategory}
            options={CATEGORY_OPTIONS}
            value={draft.category}
          />
        </div>
        <Textarea
          label="Comments"
          maxLength={4000}
          onChange={setComment}
          placeholder="What worked well? What would you change next time?"
          required
          value={draft.comment}
        />
        <Input
          id={undefined}
          label="Hotel or restaurant, optional"
          maxLength={160}
          onChange={setVendor}
          placeholder={undefined}
          value={draft.vendorName}
        />
        <Select
          label="Vendor rating"
          onChange={setRating}
          options={RATING_OPTIONS}
          value={String(draft.vendorRating ?? "")}
        />
      </SavingFields>
      <p className="mt-4 text-[length:var(--portal-meta-size)] text-brand-muted">
        Save first to add photos. Keep passports and guest contact details out of your report.
      </p>
      {error ? (
        <p className="mt-4 text-portal-danger text-sm" role="alert">
          {error}
        </p>
      ) : null}
      <div className="mt-4 flex flex-wrap gap-3">
        <Button disabled={saving} loading={saving} type="submit" variant="primary">
          {saving ? "Saving feedback..." : "Save feedback"}
        </Button>
        {onCancel ? (
          <Button disabled={saving} onClick={onCancel} type="button" variant="outline">
            Cancel
          </Button>
        ) : null}
      </div>
    </PortalForm>
  );
}

const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_PHOTO_BYTES = 4 * 1024 * 1024;
const MAX_PHOTOS = 8;

function isAcceptedPhoto(file: File) {
  return PHOTO_TYPES.includes(file.type) && file.size <= MAX_PHOTO_BYTES;
}

interface FeedbackCardHandlers {
  onDelete: (entry: FeedbackEntry) => Promise<void>;
  onRemovePhoto: (photoId: FeedbackEntry["photos"][number]["id"]) => Promise<void>;
  onUpdate: (entry: FeedbackEntry, draft: FeedbackDraft, opened: FeedbackDraft) => Promise<void>;
  onUpload: (entry: FeedbackEntry, file: File) => Promise<void>;
}

/**
 * One outcome at a time: a new action replaces the last announcement, so a stale
 * "Photo removed." can never sit beside the next action's failure.
 */
type CardActivity =
  | { kind: "idle" }
  | { kind: "busy" }
  | { kind: "done"; message: string }
  | { kind: "failed"; message: string };

function useFeedbackCardActions(
  entry: FeedbackEntry,
  { onDelete, onRemovePhoto, onUpload }: Omit<FeedbackCardHandlers, "onUpdate">
) {
  const [activity, setActivity] = useState<CardActivity>({ kind: "idle" });
  const remove = async () => {
    setActivity({ kind: "busy" });
    try {
      await onDelete(entry);
      setActivity({ kind: "idle" });
    } catch {
      setActivity({ kind: "failed", message: "Feedback could not be deleted. Try again." });
    }
  };
  const upload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }
    if (!isAcceptedPhoto(file)) {
      setActivity({
        kind: "failed",
        message: "Choose a JPEG, PNG or WebP photo no larger than 4 MB.",
      });
      event.target.value = "";
      return;
    }
    const input = event.target;
    setActivity({ kind: "busy" });
    try {
      await onUpload(entry, file);
      setActivity({ kind: "done", message: "Photo uploaded." });
    } catch {
      setActivity({
        kind: "failed",
        message: "Photo upload failed. Your comments are saved. Choose the photo again to retry.",
      });
    }
    input.value = "";
  };
  const removePhoto = async (event: React.MouseEvent<HTMLButtonElement>) => {
    const photo = entry.photos.find((item) => item.id === event.currentTarget.dataset.photoId);
    if (!photo) {
      return;
    }
    setActivity({ kind: "busy" });
    try {
      await onRemovePhoto(photo.id);
      setActivity({ kind: "done", message: "Photo removed." });
    } catch {
      setActivity({ kind: "failed", message: "Photo could not be removed. Try again." });
    }
  };
  return {
    busy: activity.kind === "busy",
    error: activity.kind === "failed" ? activity.message : "",
    remove,
    removePhoto,
    status: activity.kind === "done" ? activity.message : "",
    upload,
  };
}

function FeedbackCardHeader({ entry, withTour }: { entry: FeedbackEntry; withTour: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <h4 className="break-words font-semibold text-brand-dark text-sm">
          {categoryLabels.get(entry.category)}
        </h4>
        {withTour ? (
          <p className="mt-0.5 break-words text-[length:var(--portal-meta-size)] text-brand-muted">
            {[entry.job.jobCode, entry.job.clientName, entry.job.destination]
              .filter(Boolean)
              .join(" · ")}
          </p>
        ) : null}
      </div>
      <span className="shrink-0 text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
        {formatDisplayDate(entry.createdAt)}
      </span>
    </div>
  );
}

function FeedbackVendorLine({ entry }: { entry: FeedbackEntry }) {
  if (!entry.vendorName && entry.vendorRating === null) {
    return null;
  }
  return (
    <p className="mt-2 text-brand-dark text-sm">
      {entry.vendorName || "Vendor"} ·{" "}
      {entry.vendorRating === null ? "Not rated" : `${entry.vendorRating} / 10`}
    </p>
  );
}

function FeedbackPhotoGrid({
  busy,
  entry,
  onRemovePhoto,
}: {
  busy: boolean;
  entry: FeedbackEntry;
  onRemovePhoto: (event: React.MouseEvent<HTMLButtonElement>) => void;
}) {
  if (entry.photos.length === 0) {
    return null;
  }
  return (
    <ul className="mt-4 grid @md:grid-cols-2 gap-3">
      {entry.photos.map((photo) => (
        <li className="min-w-0" key={photo.id}>
          <FeedbackPhotoPreview
            category={categoryLabels.get(entry.category) ?? "Tour photo"}
            photo={photo}
          />
          {entry.canEdit ? (
            <Button
              className="portal-quiet-btn -ml-[0.6rem]"
              data-photo-id={photo.id}
              disabled={busy}
              onClick={onRemovePhoto}
              type="button"
            >
              Remove photo
            </Button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function FeedbackCardActions({
  busy,
  confirmDelete,
  editing,
  entry,
  onAskDelete,
  onEdit,
  onUpload,
}: {
  busy: boolean;
  confirmDelete: boolean;
  editing: boolean;
  entry: FeedbackEntry;
  onAskDelete: () => void;
  onEdit: () => void;
  onUpload: (event: React.ChangeEvent<HTMLInputElement>) => void;
}) {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      {entry.canEdit && !editing ? (
        <Button disabled={busy} onClick={onEdit} type="button" variant="small">
          Edit feedback
        </Button>
      ) : null}
      {entry.canEdit && entry.photos.length < MAX_PHOTOS ? (
        <label className="portal-small-btn cursor-pointer focus-within:outline focus-within:outline-2 focus-within:outline-citius-blue focus-within:outline-offset-2">
          <span>{busy ? "Uploading..." : "Add photo"}</span>
          <input
            accept="image/jpeg,image/png,image/webp"
            aria-label={`Add photo to ${categoryLabels.get(entry.category)}`}
            className="sr-only"
            disabled={busy}
            onChange={onUpload}
            type="file"
          />
        </label>
      ) : null}
      {entry.canDelete && !confirmDelete ? (
        <Button
          className="portal-quiet-btn text-portal-danger"
          disabled={busy}
          onClick={onAskDelete}
          type="button"
        >
          Delete feedback
        </Button>
      ) : null}
    </div>
  );
}

function FeedbackDeleteConfirm({
  busy,
  onCancel,
  onConfirm,
}: {
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="mt-3 space-y-3 border-brand-border border-t pt-3">
      <p className="text-sm">Delete this feedback and its photos? This cannot be undone.</p>
      <div className="flex gap-2">
        <Button disabled={busy} onClick={onConfirm} type="button" variant="danger">
          Delete permanently
        </Button>
        <Button disabled={busy} onClick={onCancel} type="button" variant="outline">
          Keep feedback
        </Button>
      </div>
    </div>
  );
}

function FeedbackCard({
  entry,
  onDelete,
  onRemovePhoto,
  onUpdate,
  onUpload,
  withTour,
}: {
  entry: FeedbackEntry;
  /** Says which tour it is about, where notes of several stand together. */
  withTour: boolean;
} & FeedbackCardHandlers) {
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const { busy, error, remove, removePhoto, status, upload } = useFeedbackCardActions(entry, {
    onDelete,
    onRemovePhoto,
    onUpload,
  });
  const update = async (draft: FeedbackDraft, opened: FeedbackDraft) => {
    await onUpdate(entry, draft, opened);
    setEditing(false);
  };
  const edit = () => setEditing(true);
  const cancel = () => setEditing(false);
  const askDelete = () => setConfirmDelete(true);
  const cancelDelete = () => setConfirmDelete(false);
  return (
    <article className="@container min-w-0 border-brand-border border-t py-6">
      <FeedbackCardHeader entry={entry} withTour={withTour} />
      <div className="mt-3">
        {editing ? (
          <FeedbackForm initial={entry} onCancel={cancel} onSave={update} />
        ) : (
          <p className="max-w-prose whitespace-pre-wrap break-words text-brand-dark text-sm leading-6">
            {entry.comment}
          </p>
        )}
      </div>
      <FeedbackVendorLine entry={entry} />
      <FeedbackPhotoGrid busy={busy} entry={entry} onRemovePhoto={removePhoto} />
      <p className="mt-3 text-[length:var(--portal-meta-size)] text-brand-muted">
        By {entry.authorName}
        {entry.updatedAt === entry.createdAt ? "" : " · Edited"}
      </p>
      <FeedbackCardActions
        busy={busy}
        confirmDelete={confirmDelete}
        editing={editing}
        entry={entry}
        onAskDelete={askDelete}
        onEdit={edit}
        onUpload={upload}
      />
      {entry.canEdit ? (
        <p className="mt-2 text-[length:var(--portal-meta-size)] text-brand-muted">
          JPEG, PNG or WebP. Up to 4 MB each and 8 photos per feedback.
        </p>
      ) : null}
      {confirmDelete ? (
        <FeedbackDeleteConfirm busy={busy} onCancel={cancelDelete} onConfirm={remove} />
      ) : null}
      <p
        aria-live="polite"
        className={status ? "mt-2 text-portal-success text-sm" : ""}
        role="status"
      >
        {status}
      </p>
      {error ? (
        <p className="mt-2 text-portal-danger text-sm" role="alert">
          {error}
        </p>
      ) : null}
    </article>
  );
}

export function PostTourFeedbackView({
  entries,
  job,
  loading = false,
  onSave,
  ...actions
}: {
  entries: FeedbackEntry[];
  job: FeedbackJob | null;
  loading?: boolean;
  onSave: (draft: FeedbackDraft) => Promise<void>;
} & FeedbackCardHandlers) {
  const [status, setStatus] = useState("");
  const save = async (draft: FeedbackDraft) => {
    await onSave(draft);
    setStatus("Feedback saved. Add photos to your report.");
  };
  return (
    <div className="grid max-w-3xl gap-10">
      {job?.canCompose ? (
        <section aria-labelledby="add-team-feedback">
          <h3
            className="mb-4 font-heading font-semibold text-base text-brand-dark"
            id="add-team-feedback"
          >
            Add feedback
          </h3>
          <FeedbackForm key={job.jobCardId} onSave={save} />
          <p
            aria-live="polite"
            className={status ? "mt-4 text-portal-success text-sm" : ""}
            role="status"
          >
            {status}
          </p>
        </section>
      ) : null}
      <section aria-label="Team feedback" className="min-w-0">
        <h3 className="mb-3 font-heading font-semibold text-base text-brand-dark">
          {job ? "Feedback for this tour" : "Latest team feedback"}
        </h3>
        {loading ? (
          <p className="text-brand-muted text-sm" role="status">
            Loading feedback...
          </p>
        ) : null}
        {!loading && entries.length === 0 ? (
          <p className="text-brand-muted text-sm">
            No post-tour feedback yet.
            {job?.canCompose
              ? " Add a note about this trip."
              : " Reports appear here when tour managers add them."}
          </p>
        ) : null}
        {entries.map((entry) => (
          <FeedbackCard entry={entry} key={entry.id} withTour={!job} {...actions} />
        ))}
      </section>
    </div>
  );
}
