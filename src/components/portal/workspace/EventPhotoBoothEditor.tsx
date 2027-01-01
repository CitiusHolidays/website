"use client";

import type { Id } from "@convex/_generated/dataModel";
import Image from "next/image";
import {
  type ChangeEvent,
  type FormEvent,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { usePortalConfirm } from "@/components/portal/PortalConfirmDialog";
import { PortalFigureStrip } from "@/components/portal/PortalFigureStrip";
import { FormChecksProvider, PortalForm } from "@/components/portal/PortalForm";
import { FileField, FormNote, Input, Select } from "@/components/portal/PortalModalForm";
import { SavingFields } from "@/components/portal/SavingFields";
import { useFormChecks } from "@/components/portal/useFormChecks";
import { Button } from "@/components/ui/application-button";
import { Checkbox } from "@/components/ui/application-checkbox";
import type {
  BoothArtwork,
  BoothAvailability,
  BoothManagementState,
  BoothScene,
  BoothSceneDraft,
  BoothSceneKey,
  BoothStaffOption,
} from "@/lib/eventPhotoBooth/contracts";
import {
  BOOTH_ARTWORK_URLS,
  BOOTH_METRICS,
  BOOTH_THUMBNAIL_URLS,
  DEFAULT_BOOTH_SCENES,
} from "@/lib/eventPhotoBooth/contracts";

import { loadSourcePhoto, releaseBoothPhoto } from "@/lib/eventPhotoBooth/imageEngine";
import { errorAsSent, errorWords } from "@/lib/portal/errorWords";
import { EventPhotoBoothPreview } from "./EventPhotoBoothPreview";
import { Badge, Panel } from "./portalWorkspaceListUi";

const META = "text-[length:var(--portal-meta-size)] text-brand-muted";
const BACKGROUND_ACCEPT = "image/jpeg,image/png,image/webp";
const CATEGORY_OPTIONS = [
  { label: "Travel", value: "travel" },
  { label: "Pilgrimage", value: "pilgrimage" },
];
const METRIC_LABELS = {
  creation_completed: "Photos created",
  download_action: "Download actions",
  enquiry_entry: "Enquiry clicks",
  share_attempt: "Share attempts",
  visit: "Visits",
} as const;

export interface EventPhotoBoothEditorProps {
  loadMoreStaff: () => void;
  publishScenes: (args: { expectedRevision: number }) => Promise<number>;
  saveDraftScenes: (args: {
    expectedRevision: number;
    scenes: BoothSceneDraft[];
  }) => Promise<number>;
  setAvailability: (args: { availability: BoothAvailability }) => Promise<null>;
  setStaffAssignment: (args: { staffId: Id<"staffUsers">; assigned: boolean }) => Promise<null>;
  staff: BoothStaffOption[];
  staffStatus: "LoadingFirstPage" | "CanLoadMore" | "LoadingMore" | "Exhausted";
  state: BoothManagementState;
  uploadArtwork: (args: {
    bytes: ArrayBuffer;
  }) => Promise<{ artwork: BoothArtwork; artworkUrl: string }>;
}

function errorMessage(error: Error) {
  const sent = errorAsSent(error);
  const messages = {
    ARTWORK_TOO_LARGE: "Choose a smaller background image.",
    ARTWORK_UNAVAILABLE: "A background is unavailable. Replace it, then save and publish again.",
    CONFIG_UNAVAILABLE: "The booth settings are unavailable. Reload and try again.",
    FORBIDDEN: "Your event access has changed. Ask an Admin or Director to check it.",
    INVALID_ARTWORK: "Choose a valid JPEG, PNG or WebP background.",
    INVALID_SCENE_ID: "A scene could not be saved. Reload the latest draft and add it again.",
    INVALID_SCENE_TEXT: "Check each scene's English and Hindi names and captions before saving.",
    INVALID_SCENES: "Keep between 1 and 24 scenes in the draft.",
    INVALID_STAFF: "This staff member is unavailable. Reload the staff list and try again.",
    NO_VISIBLE_SCENES: "Show at least one scene and publish it before opening the booth.",
    REVISION_CONFLICT:
      "Another event manager changed the scenes. Your edits are kept here. Load the latest saved draft before saving again.",
  };
  return (
    Object.entries(messages).find(([code]) => code === sent)?.[1] ??
    errorWords(error) ??
    "The change could not be saved. Your edits are still on this page. Keep it open and try again."
  );
}

async function prepareArtwork(file: File): Promise<ArrayBuffer> {
  const photo = await loadSourcePhoto(file);
  try {
    const blob = await new Promise<Blob | null>((resolve) =>
      photo.canvas.toBlob(resolve, "image/jpeg", 0.8)
    );
    if (blob && blob.size <= 900_000) {
      return blob.arrayBuffer();
    }
    throw new Error("This artwork is too large after resizing. Choose a smaller image.");
  } finally {
    releaseBoothPhoto(photo);
  }
}

function sceneCategory(value: string): BoothScene["category"] {
  return value === "pilgrimage" ? "pilgrimage" : "travel";
}

function SceneFields({
  busy,
  index,
  moveScene,
  scene,
  total,
  update,
}: {
  busy: boolean;
  index: number;
  moveScene: (position: string) => void;
  scene: BoothScene;
  total: number;
  update: (scene: BoothScene) => void;
}) {
  const changeCategory = (value: string) => update({ ...scene, category: sceneCategory(value) });
  const changeVisibility = (visible: boolean) => update({ ...scene, visible });
  const changeText = (field: "caption" | "title", language: "en" | "hi") => (value: string) =>
    update({ ...scene, [field]: { ...scene[field], [language]: value } });
  const positions = Array.from({ length: total }, (_, position) => ({
    label: `${position + 1} of ${total}`,
    value: String(position),
  }));
  return (
    <div className="grid min-w-0 gap-4 border-brand-border border-t pt-5 sm:grid-cols-2">
      <Input
        label="English destination"
        maxLength={80}
        onChange={changeText("title", "en")}
        required
        value={scene.title.en}
      />
      <Input
        label="Hindi destination"
        lang="hi"
        maxLength={80}
        onChange={changeText("title", "hi")}
        required
        value={scene.title.hi}
      />
      <Input
        label="English caption"
        maxLength={160}
        onChange={changeText("caption", "en")}
        value={scene.caption.en}
      />
      <Input
        label="Hindi caption"
        lang="hi"
        maxLength={160}
        onChange={changeText("caption", "hi")}
        value={scene.caption.hi}
      />
      <Select
        disabled={busy}
        label="Category"
        onChange={changeCategory}
        options={CATEGORY_OPTIONS}
        value={scene.category}
      />
      <Select
        disabled={busy}
        label="Display order"
        onChange={moveScene}
        options={positions}
        value={String(index)}
      />
      <Checkbox
        aria-label="Show to visitors"
        checked={scene.visible}
        className="portal-form-option justify-self-start"
        disabled={busy}
        onCheckedChange={changeVisibility}
      >
        Show to visitors
      </Checkbox>
    </div>
  );
}

const THUMBNAIL_SIZES = "160px";

/**
 * A 160px card. Bundled scenes use their precomputed 192px/384px WebP pair, so
 * the card stays sharp on 2x screens; uploaded artwork goes through the image
 * optimizer at card size instead of downloading the full-size original.
 */
function BackgroundThumbnail({
  bundled,
  label,
  src,
}: {
  bundled: BoothSceneKey | null;
  label: string;
  src: string;
}) {
  const [failed, setFailed] = useState(false);
  return failed ? (
    <p
      className="flex h-28 w-40 items-center rounded-lg bg-brand-light p-3 text-brand-muted text-sm"
      role="status"
    >
      Background unavailable
    </p>
  ) : (
    <picture>
      {bundled ? (
        <source
          sizes={THUMBNAIL_SIZES}
          srcSet={`${BOOTH_THUMBNAIL_URLS[bundled].small} 192w, ${BOOTH_THUMBNAIL_URLS[bundled].large} 384w`}
          type="image/webp"
        />
      ) : null}
      <Image
        alt={label}
        className="h-28 w-40 rounded-lg border border-brand-border bg-brand-light object-cover"
        height={112}
        loading="eager"
        onError={() => setFailed(true)}
        quality={90}
        sizes={THUMBNAIL_SIZES}
        src={bundled ? BOOTH_THUMBNAIL_URLS[bundled].large : src}
        unoptimized={Boolean(bundled)}
        width={160}
      />
    </picture>
  );
}

const TEMPLATE_OPTIONS = [
  { disabled: true, label: "Choose a template…", value: "" },
  ...DEFAULT_BOOTH_SCENES.map((scene) => ({ label: scene.title.en, value: scene.id })),
];

function focusField(id: string) {
  document.getElementById(id)?.focus();
}

function TemplateChooser({
  adding,
  apply,
  busy,
  cancel,
}: {
  adding: boolean;
  apply: (preset: BoothSceneDraft) => void;
  busy: boolean;
  cancel: () => void;
}) {
  const [templateId, setTemplateId] = useState("");
  const selectId = useId();
  const chooser = useRef<HTMLFieldSetElement>(null);
  const confirmed = useRef(false);
  const preset = DEFAULT_BOOTH_SCENES.find((scene) => scene.id === templateId);
  useEffect(() => focusField(selectId), [selectId]);
  const confirm = () => {
    if (preset && !confirmed.current) {
      confirmed.current = true;
      apply(preset);
    }
  };
  useEffect(() => {
    const element = chooser.current;
    // The open list sits outside this element: there, Escape closes the list and nothing else.
    const cancelOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        cancel();
      }
    };
    element?.addEventListener("keydown", cancelOnEscape);
    return () => element?.removeEventListener("keydown", cancelOnEscape);
  }, [cancel]);
  return (
    <fieldset className="min-w-0 space-y-4 border-brand-border border-t pt-5" ref={chooser}>
      <legend className="sr-only">
        {adding ? "Add a destination from a template" : "Change this scene to a template"}
      </legend>
      <div className="max-w-sm">
        <Select
          disabled={busy}
          help={adding ? "" : "Replaces the background and default text. Keeps your custom text."}
          id={selectId}
          label="Destination template"
          onChange={setTemplateId}
          options={TEMPLATE_OPTIONS}
          value={templateId}
        />
      </div>
      {preset?.artwork.kind === "bundled" ? (
        <div className="flex flex-wrap items-center gap-4">
          <BackgroundThumbnail
            bundled={preset.artwork.key}
            key={preset.id}
            label={`${preset.title.en} template preview`}
            src={BOOTH_THUMBNAIL_URLS[preset.artwork.key].large}
          />
          <div className="text-sm">
            <p className="font-medium">
              {preset.title.en} · <span lang="hi">{preset.title.hi}</span>
            </p>
            <p className={`mt-0.5 ${META}`}>
              {preset.category === "travel" ? "Travel" : "Pilgrimage"}
            </p>
          </div>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button disabled={!preset} onClick={confirm} type="button" variant="primary">
          {adding ? "Add selected destination" : "Apply template"}
        </Button>
        <Button
          aria-label={adding ? "Cancel adding destination" : "Cancel template change"}
          onClick={cancel}
          type="button"
          variant="outline"
        >
          Cancel
        </Button>
      </div>
    </fieldset>
  );
}

interface NewDestination {
  category: BoothScene["category"];
  file: File;
  title: BoothScene["title"];
}

const EMPTY_DESTINATION = { category: "travel", en: "", hasFile: false, hi: "" };

function NewDestinationForm({
  busy,
  create,
  cancel,
}: {
  busy: boolean;
  create: (destination: NewDestination) => Promise<string | null>;
  cancel: () => void;
}) {
  const fields = useRef<HTMLFieldSetElement>(null);
  const english = useRef<HTMLInputElement>(null);
  const background = useRef<HTMLInputElement>(null);
  const backgroundId = useId();
  const confirmButton = useRef<HTMLButtonElement>(null);
  const confirming = useRef(false);
  const [error, setError] = useState("");
  const [form, setForm] = useState(EMPTY_DESTINATION);
  const { check, checks } = useFormChecks({
    problems: () => ({
      en: form.en.trim() ? null : "Enter the English destination name.",
      hi: form.hi.trim() ? null : "Enter the Hindi destination name.",
    }),
    rootRef: fields,
    values: form,
  });
  const hasEdits = Boolean(form.en || form.hi || form.hasFile || form.category === "pilgrimage");
  useEffect(() => english.current?.focus(), []);
  useEffect(() => {
    if (error) {
      confirmButton.current?.focus();
    }
  }, [error]);
  useEffect(() => {
    if (!hasEdits) {
      return;
    }
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasEdits]);
  const change = (edit: Partial<typeof EMPTY_DESTINATION>) =>
    setForm((previous) => ({ ...previous, ...edit }));
  const confirm = async () => {
    if (confirming.current || !check()) {
      return;
    }
    const file = background.current?.files?.[0];
    if (!file) {
      return;
    }
    confirming.current = true;
    setError("");
    const failure = await create({
      category: sceneCategory(form.category),
      file,
      title: { en: form.en.trim(), hi: form.hi.trim() },
    });
    confirming.current = false;
    if (failure) {
      setError(failure);
    }
  };
  return (
    <fieldset
      className="min-w-0 space-y-4 border-brand-border border-t pt-5"
      data-own-checks
      ref={fields}
    >
      <legend className="sr-only">Create a new destination</legend>
      <FormChecksProvider checks={checks}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            fieldKey="en"
            label="English destination"
            maxLength={80}
            onChange={(en: string) => change({ en })}
            ref={english}
            required
            value={form.en}
          />
          <Input
            fieldKey="hi"
            label="Hindi destination"
            lang="hi"
            maxLength={80}
            onChange={(hi: string) => change({ hi })}
            required
            value={form.hi}
          />
          <Select
            disabled={busy}
            label="Category"
            onChange={(category: string) => change({ category })}
            options={CATEGORY_OPTIONS}
            value={form.category}
          />
        </div>
        <FileField
          accept={BACKGROUND_ACCEPT}
          aria-label="Destination background"
          help="JPEG, PNG or WebP, up to 12 MB. Scenery only."
          inputId={backgroundId}
          label="Destination background"
          onChange={(event: ChangeEvent<HTMLInputElement>) =>
            change({ hasFile: Boolean(event.target.files?.length) })
          }
          ref={background}
          required
        />
        {error ? (
          <p className="portal-form-alert" role="alert">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button onClick={confirm} ref={confirmButton} type="button" variant="primary">
            Add new destination
          </Button>
          <Button
            aria-label="Cancel adding destination"
            onClick={cancel}
            type="button"
            variant="outline"
          >
            Cancel
          </Button>
        </div>
      </FormChecksProvider>
    </fieldset>
  );
}

function AddDestinationChooser({
  apply,
  busy,
  create,
  cancel,
}: {
  apply: (preset: BoothSceneDraft) => void;
  busy: boolean;
  create: (destination: NewDestination) => Promise<string | null>;
  cancel: () => void;
}) {
  const [mode, setMode] = useState<"template" | "custom" | null>(null);
  const firstChoice = useRef<HTMLButtonElement>(null);
  useEffect(() => firstChoice.current?.focus(), []);
  if (mode === "template") {
    return <TemplateChooser adding apply={apply} busy={busy} cancel={cancel} />;
  }
  if (mode === "custom") {
    return <NewDestinationForm busy={busy} cancel={cancel} create={create} />;
  }
  return (
    <div className="flex flex-wrap gap-2 border-brand-border border-t pt-5">
      <Button onClick={() => setMode("template")} ref={firstChoice} type="button" variant="outline">
        Use a template
      </Button>
      <Button onClick={() => setMode("custom")} type="button" variant="outline">
        Create a new destination
      </Button>
      <Button
        aria-label="Cancel adding destination"
        className="min-h-11 px-3 font-semibold text-citius-blue text-sm"
        onClick={cancel}
        type="button"
      >
        Cancel
      </Button>
    </div>
  );
}

function SceneNavigation({
  disabled,
  index,
  next,
  previous,
  total,
}: {
  disabled: boolean;
  index: number;
  next: () => void;
  previous: () => void;
  total: number;
}) {
  return (
    <div className="flex items-center gap-1">
      <Button
        aria-label="Previous scene"
        disabled={index <= 0 || disabled}
        onClick={previous}
        type="button"
        variant="outline"
      >
        Previous
      </Button>
      <span
        aria-live="polite"
        className="whitespace-nowrap px-2 text-brand-muted text-sm tabular-nums"
      >
        <span className="sr-only">Scene </span>
        {index + 1} of {total}
      </span>
      <Button
        aria-label="Next scene"
        disabled={index < 0 || index >= total - 1 || disabled}
        onClick={next}
        type="button"
        variant="outline"
      >
        Next
      </Button>
    </div>
  );
}

function StaffAssignment({
  person,
  busy,
  change,
}: {
  person: BoothStaffOption;
  busy: boolean;
  change: (person: BoothStaffOption) => void;
}) {
  const toggle = () => change(person);
  const privileged = hasAutomaticAccess(person);
  return (
    <li className="flex min-h-14 items-center justify-between gap-4 border-brand-border border-t py-2 first:border-t-0">
      <div className="min-w-0">
        <p className="break-words font-medium text-sm">{person.name}</p>
        <p className={META}>
          {person.roles.join(", ")}
          {person.active ? "" : " · Inactive"}
        </p>
      </div>
      {privileged ? (
        <span className={`shrink-0 ${META}`}>Automatic access</span>
      ) : (
        <Button
          aria-label={
            person.assigned ? `Remove access for ${person.name}` : `Give access to ${person.name}`
          }
          className="shrink-0 max-md:min-h-11!"
          disabled={busy || !(person.active || person.assigned)}
          onClick={toggle}
          type="button"
          variant="small"
        >
          {person.assigned ? "Remove access" : "Give access"}
        </Button>
      )}
    </li>
  );
}

const SEARCH_RESULT_LIMIT = 8;

function hasAutomaticAccess(person: BoothStaffOption) {
  return person.roles.some((role) => role === "Admin" || role === "Directors");
}

function matchesStaffSearch(person: BoothStaffOption, term: string) {
  return `${person.name} ${person.roles.join(" ")}`.toLowerCase().includes(term);
}

function StaffSearch({
  busy,
  change,
  candidates,
  props,
}: {
  busy: boolean;
  change: (person: BoothStaffOption) => void;
  candidates: BoothStaffOption[];
  props: EventPhotoBoothEditorProps;
}) {
  const searchId = useId();
  const resultsId = useId();
  const [query, setQuery] = useState("");
  const term = query.trim().toLowerCase();
  const matches = term ? candidates.filter((person) => matchesStaffSearch(person, term)) : [];
  const shown = matches.slice(0, SEARCH_RESULT_LIMIT);
  const { staffStatus } = props;
  const canLoadMore = staffStatus === "CanLoadMore" || staffStatus === "LoadingMore";
  const loadedStaff = canLoadMore ? `${props.staff.length} staff loaded so far.` : "";
  let summary = `Type a name or role to find someone. ${loadedStaff}`.trim();
  if (term && matches.length === 0) {
    summary = canLoadMore
      ? "No match among the staff loaded so far. Load more staff to search everyone."
      : "No matching staff.";
  } else if (matches.length > shown.length) {
    summary = `Showing ${shown.length} of ${matches.length} matches. Keep typing to narrow the list.`;
  } else if (term) {
    summary = "";
  }
  return (
    <div className="min-w-0">
      <Input
        aria-controls={resultsId}
        aria-describedby={`${resultsId}-summary`}
        autoComplete="off"
        id={searchId}
        label="Give someone access"
        onChange={setQuery}
        placeholder="Search by name or role"
        type="search"
        value={query}
      />
      <p aria-live="polite" className={`mt-1.5 empty:hidden ${META}`} id={`${resultsId}-summary`}>
        {summary}
      </p>
      <ul className="mt-2" id={resultsId}>
        {shown.map((person) => (
          <StaffAssignment busy={busy} change={change} key={person.id} person={person} />
        ))}
      </ul>
      {canLoadMore ? (
        <Button
          className="mt-3 max-md:min-h-11!"
          disabled={staffStatus === "LoadingMore"}
          onClick={props.loadMoreStaff}
          type="button"
          variant="small"
        >
          {staffStatus === "LoadingMore" ? "Loading staff…" : "Load more staff"}
        </Button>
      ) : null}
    </div>
  );
}

function StaffAssignments({
  busy,
  change,
  props,
}: {
  busy: boolean;
  change: (person: BoothStaffOption) => void;
  props: EventPhotoBoothEditorProps;
}) {
  const { staff, staffStatus } = props;
  if (!props.state.canManageAssignments) {
    return null;
  }
  const assigned: BoothStaffOption[] = [];
  const candidates: BoothStaffOption[] = [];
  for (const person of staff) {
    (person.assigned && !hasAutomaticAccess(person) ? assigned : candidates).push(person);
  }
  return (
    <Panel
      subtitle="Assigned staff can edit and publish scenes, and open or close the booth. Admins and Directors always have access."
      title="Event staff access"
    >
      {staffStatus === "LoadingFirstPage" ? (
        <p className="text-brand-muted text-sm" role="status">
          Loading staff…
        </p>
      ) : (
        <div className="grid @3xl:grid-cols-2 items-start @3xl:gap-10 gap-6">
          <div className="min-w-0">
            <h3 className="flex items-baseline gap-2 font-medium text-brand-dark text-sm">
              Has access
              <span aria-hidden="true" className="font-normal text-brand-muted tabular-nums">
                {assigned.length}
              </span>
              <span className="sr-only">, {assigned.length} assigned</span>
            </h3>
            {assigned.length > 0 ? (
              <ul className="mt-1">
                {assigned.map((person) => (
                  <StaffAssignment busy={busy} change={change} key={person.id} person={person} />
                ))}
              </ul>
            ) : (
              <p className="mt-1.5 text-brand-muted text-sm">
                {staff.length === 0 ? "No staff records available." : "No one is assigned yet."}
              </p>
            )}
          </div>
          <StaffSearch busy={busy} candidates={candidates} change={change} props={props} />
        </div>
      )}
    </Panel>
  );
}

/** The editor's latest outcome: nothing, a status announcement, or an error. */
type EditorNotice =
  | { kind: "none" }
  | { kind: "status"; text: string }
  | { kind: "error"; text: string };

type TemplateAction = "add" | "replace" | null;
type NextStep = "open" | "publish" | "save" | null;

/** The one step the page points at with its filled button. A clash has no safe step to point at. */
function nextStep({
  availability,
  conflict,
  dirty,
  templateAction,
  unpublished,
}: {
  availability: BoothAvailability;
  conflict: boolean;
  dirty: boolean;
  templateAction: TemplateAction;
  unpublished: boolean;
}): NextStep {
  if (conflict || templateAction) {
    return null;
  }
  if (dirty) {
    return "save";
  }
  if (unpublished) {
    return "publish";
  }
  return availability === "closed" ? "open" : null;
}

function draftStatusFor(dirty: boolean, unpublished: boolean) {
  if (dirty) {
    return { label: "Unsaved changes", tone: "amber" };
  }
  return unpublished
    ? { label: "Saved draft · not published", tone: "blue" }
    : { label: "Published", tone: "green" };
}

function useBoothEditor(props: EventPhotoBoothEditorProps) {
  const { state } = props;
  const [draft, setDraft] = useState({
    dirty: false,
    revision: state.revision,
    scenes: state.draftScenes,
  });
  const [selectedId, setSelectedId] = useState(state.draftScenes[0]?.id ?? "");
  const [templateAction, setTemplateAction] = useState<TemplateAction>(null);
  const [busy, setBusy] = useState<false | "saving" | "uploading">(false);
  // One outcome at a time, so a fresh failure never sits beside the previous success.
  const [notice, setNotice] = useState<EditorNotice>({ kind: "none" });
  const message = notice.kind === "status" ? notice.text : "";
  const error = notice.kind === "error" ? notice.text : "";
  const setMessage = (text: string) => setNotice({ kind: "status", text });
  const setError = (text: string) => setNotice({ kind: "error", text });
  if (state.revision > draft.revision && !draft.dirty && !busy) {
    setDraft({ dirty: false, revision: state.revision, scenes: state.draftScenes });
  }
  const selected = draft.scenes.find((scene) => scene.id === selectedId) ?? draft.scenes[0];
  const index = selected ? draft.scenes.indexOf(selected) : -1;
  const conflict = state.revision > draft.revision;
  let statusMessage = busy ? "Saving change…" : message;
  if (busy === "uploading") {
    statusMessage = "Uploading background…";
  }
  const unpublished =
    JSON.stringify(draft.scenes.map(({ artworkUrl: _url, ...scene }) => scene)) !==
    JSON.stringify(state.publishedScenes.map(({ artworkUrl: _url, ...scene }) => scene));

  useEffect(() => {
    if (!draft.dirty) {
      return;
    }
    const warnBeforeLeaving = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", warnBeforeLeaving);
    return () => window.removeEventListener("beforeunload", warnBeforeLeaving);
  }, [draft.dirty]);

  const beginChange = (operation: "saving" | "uploading" = "saving") => {
    setBusy(operation);
    setNotice({ kind: "none" });
  };
  const reportFailure = (failure: Error) => setError(errorMessage(failure));
  const update = (scene: BoothScene) =>
    setDraft((previous) => ({
      ...previous,
      dirty: true,
      scenes: previous.scenes.map((item) => (item.id === scene.id ? scene : item)),
    }));
  const addScene = (content: Omit<BoothScene, "id">) => {
    if (draft.scenes.length >= 24) {
      return false;
    }
    const scene: BoothScene = {
      ...content,
      id: `scene-${crypto.randomUUID().slice(0, 8)}`,
    };
    setDraft((previous) =>
      previous.scenes.length >= 24
        ? previous
        : { ...previous, dirty: true, scenes: [...previous.scenes, scene] }
    );
    setSelectedId(scene.id);
    setMessage(`${scene.title.en} added to the draft.`);
    return true;
  };
  const createDestination = async ({ title, category, file }: NewDestination) => {
    if (busy || draft.scenes.length >= 24) {
      return "The draft already has 24 scenes.";
    }
    if (!(title.en.trim() && title.hi.trim())) {
      return "Enter both destination names.";
    }
    beginChange("uploading");
    let failureMessage: string | null = null;
    try {
      const result = await props.uploadArtwork({ bytes: await prepareArtwork(file) });
      if (!addScene({ ...result, caption: { en: "", hi: "" }, category, title, visible: true })) {
        failureMessage = "The draft already has 24 scenes.";
      }
    } catch (failure) {
      failureMessage = errorMessage(
        failure instanceof Error ? failure : new Error("Background upload failed. Try again.")
      );
    }
    setBusy(false);
    return failureMessage;
  };
  const applyTemplate = (preset: BoothSceneDraft) => {
    if (!selected || preset.artwork.kind !== "bundled") {
      return;
    }
    const text = (field: "title" | "caption", language: "en" | "hi") =>
      !selected[field][language].trim() ||
      DEFAULT_BOOTH_SCENES.some(
        (candidate) => candidate[field][language] === selected[field][language]
      )
        ? preset[field][language]
        : selected[field][language];
    update({
      ...selected,
      artwork: preset.artwork,
      artworkUrl: BOOTH_ARTWORK_URLS[preset.artwork.key],
      caption: { en: text("caption", "en"), hi: text("caption", "hi") },
      category: preset.category,
      title: { en: text("title", "en"), hi: text("title", "hi") },
    });
    setMessage(`${preset.title.en} template applied to this draft.`);
  };
  const previousScene = () => {
    if (index > 0) {
      setSelectedId(draft.scenes[index - 1].id);
    }
  };
  const nextScene = () => {
    if (index >= 0 && index < draft.scenes.length - 1) {
      setSelectedId(draft.scenes[index + 1].id);
    }
  };
  const moveScene = (value: string) => {
    const position = Number(value);
    if (
      !(selected && Number.isInteger(position)) ||
      position < 0 ||
      position >= draft.scenes.length ||
      position === index
    ) {
      return;
    }
    const scenes = draft.scenes.filter((scene) => scene.id !== selected.id);
    scenes.splice(position, 0, selected);
    setSelectedId(selected.id);
    setDraft((previous) => ({ ...previous, dirty: true, scenes }));
  };
  const loadLatest = () => {
    setDraft({ dirty: false, revision: state.revision, scenes: state.draftScenes });
    setMessage("Latest saved draft loaded.");
  };
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const invalidScene = draft.scenes.find(
      (scene) => !(scene.title.en.trim() && scene.title.hi.trim())
    );
    if (invalidScene) {
      setSelectedId(invalidScene.id);
      setError("Every scene needs an English and Hindi destination name.");
      return;
    }
    beginChange();
    try {
      const revision = await props.saveDraftScenes({
        expectedRevision: draft.revision,
        scenes: draft.scenes.map(({ artworkUrl: _url, ...scene }) => scene),
      });
      setDraft({ ...draft, dirty: false, revision });
      setMessage("Draft saved. Publish to update the visitor page.");
    } catch (failure) {
      reportFailure(
        failure instanceof Error
          ? failure
          : new Error(
              "The draft could not be saved. Your edits are still on this page. Keep it open and try again."
            )
      );
    }
    setBusy(false);
  };
  const publish = async () => {
    beginChange();
    try {
      const revision = await props.publishScenes({ expectedRevision: draft.revision });
      setDraft({ ...draft, dirty: false, revision });
      setMessage("Scenes published for visitors.");
    } catch (failure) {
      reportFailure(
        failure instanceof Error ? failure : new Error("Publishing failed. Try again.")
      );
    }
    setBusy(false);
  };
  const toggleAvailability = async () => {
    beginChange();
    try {
      const availability = state.availability === "open" ? "closed" : "open";
      await props.setAvailability({ availability });
      setMessage(
        availability === "open"
          ? "The event is open to anyone with its link."
          : "The event is closed to visitors."
      );
    } catch (failure) {
      reportFailure(
        failure instanceof Error
          ? failure
          : new Error("Availability could not be changed. Try again.")
      );
    }
    setBusy(false);
  };
  const upload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!(file && selected)) {
      return;
    }
    beginChange("uploading");
    try {
      const result = await props.uploadArtwork({ bytes: await prepareArtwork(file) });
      update({ ...selected, ...result });
      setMessage("Background uploaded. Save and publish to show it to visitors.");
    } catch (failure) {
      reportFailure(
        failure instanceof Error ? failure : new Error("Artwork could not be uploaded. Try again.")
      );
    }
    setBusy(false);
  };
  const assign = async (person: BoothStaffOption) => {
    beginChange();
    try {
      await props.setStaffAssignment({ assigned: !person.assigned, staffId: person.id });
      setMessage(
        person.assigned
          ? `Event access removed for ${person.name}.`
          : `Event access assigned to ${person.name}.`
      );
    } catch (failure) {
      reportFailure(
        failure instanceof Error
          ? failure
          : new Error("Staff access could not be changed. Try again.")
      );
    }
    setBusy(false);
  };

  return {
    addScene,
    applyTemplate,
    assign,
    busy: Boolean(busy),
    conflict,
    createDestination,
    draft,
    draftStatus: draftStatusFor(draft.dirty, unpublished),
    error,
    index,
    loadLatest,
    moveScene,
    nextScene,
    previousScene,
    publish,
    save,
    selected,
    selectScene: setSelectedId,
    setTemplateAction,
    statusMessage,
    step: nextStep({
      availability: state.availability,
      conflict,
      dirty: draft.dirty,
      templateAction,
      unpublished,
    }),
    templateAction,
    toggleAvailability,
    unpublished,
    update,
    upload,
  };
}

function publishHintFor({
  conflict,
  dirty,
  unpublished,
}: {
  conflict: boolean;
  dirty: boolean;
  unpublished: boolean;
}) {
  if (dirty) {
    return "Save your draft first; publishing shows it to guests.";
  }
  return unpublished && !conflict ? "Publishing shows the saved draft to guests." : "";
}

function SelectedSceneFields({
  applyTemplate,
  busy,
  cancelTemplate,
  index,
  moveScene,
  openTemplates,
  revision,
  scene,
  scenes,
  templateAction,
  templateButtonRef,
  update,
  upload,
}: {
  applyTemplate: (preset: BoothSceneDraft) => void;
  busy: boolean;
  cancelTemplate: () => void;
  index: number;
  moveScene: (position: string) => void;
  openTemplates: () => void;
  revision: number;
  scene: BoothScene;
  scenes: BoothScene[];
  templateAction: TemplateAction;
  templateButtonRef: RefObject<HTMLButtonElement | null>;
  update: (scene: BoothScene) => void;
  upload: (event: ChangeEvent<HTMLInputElement>) => void;
}) {
  const uploadId = useId();
  return (
    <>
      <div className="flex flex-col items-start gap-x-6 gap-y-4 border-brand-border border-t pt-5 sm:flex-row">
        <figure className="space-y-1.5">
          <BackgroundThumbnail
            bundled={scene.artwork.kind === "bundled" ? scene.artwork.key : null}
            key={`${scene.id}:${scene.artworkUrl}`}
            label={`Current background for ${scene.title.en}`}
            src={scene.artworkUrl}
          />
          <figcaption className={META}>Current background</figcaption>
        </figure>
        <div className="w-full min-w-0 flex-1 space-y-4">
          <FileField
            accept={BACKGROUND_ACCEPT}
            aria-label="Upload replacement background"
            help="JPEG, PNG or WebP, up to 12 MB. Keeps destination names. Scenery only."
            inputId={uploadId}
            label="Upload replacement background"
            onChange={upload}
          />
          <Button
            aria-expanded={templateAction === "replace"}
            onClick={openTemplates}
            ref={templateButtonRef}
            type="button"
            variant="outline"
          >
            Choose destination template
          </Button>
        </div>
      </div>
      {templateAction === "replace" ? (
        <TemplateChooser
          adding={false}
          apply={applyTemplate}
          busy={busy}
          cancel={cancelTemplate}
          key={`replace-${scene.id}-${revision}`}
        />
      ) : null}
      <SceneFields
        busy={busy}
        index={index}
        moveScene={moveScene}
        scene={scene}
        total={scenes.length}
        update={update}
      />
    </>
  );
}

function SceneDraftActions({
  busy,
  conflict,
  dirty,
  discardEdits,
  publish,
  publishHint,
  publishHintId,
  step,
  templateAction,
  unpublished,
}: {
  busy: boolean;
  conflict: boolean;
  dirty: boolean;
  discardEdits: () => void;
  publish: () => void;
  publishHint: string;
  publishHintId: string;
  step: NextStep;
  templateAction: TemplateAction;
  unpublished: boolean;
}) {
  const templateOpen = templateAction !== null;
  return (
    <>
      <div className="mt-5 flex flex-wrap gap-2 border-brand-border border-t pt-5">
        <Button
          disabled={busy || !dirty || conflict || templateOpen}
          type="submit"
          variant={step === "save" ? "primary" : "outline"}
        >
          Save draft
        </Button>
        <Button
          aria-describedby={publishHint ? publishHintId : undefined}
          disabled={busy || dirty || conflict || !unpublished || templateOpen}
          onClick={publish}
          type="button"
          variant={step === "publish" ? "primary" : "outline"}
        >
          Publish scenes
        </Button>
        {dirty || conflict ? (
          <Button
            className="min-h-11 px-3 font-semibold text-citius-blue text-sm"
            disabled={busy || templateAction === "add"}
            onClick={discardEdits}
            type="button"
          >
            Discard edits and reload
          </Button>
        ) : null}
      </div>
      {publishHint ? (
        <p className={`mt-2 ${META}`} id={publishHintId}>
          {publishHint}
        </p>
      ) : null}
    </>
  );
}

function SceneEditor({ editor }: { editor: ReturnType<typeof useBoothEditor> }) {
  const {
    draft,
    selected,
    index,
    conflict,
    unpublished,
    draftStatus,
    busy,
    update,
    selectScene,
    addScene,
    applyTemplate,
    createDestination,
    moveScene,
    previousScene,
    nextScene,
    loadLatest,
    save,
    publish,
    upload,
    setTemplateAction,
    step,
    templateAction,
  } = editor;

  const addButton = useRef<HTMLButtonElement>(null);
  const sceneSelectId = useId();
  const templateButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<"add" | "scene" | "template" | null>(null);
  useEffect(() => {
    if (templateAction !== null) {
      return;
    }
    const target = { add: addButton.current, scene: null, template: templateButton.current };
    const button = returnFocus.current ? target[returnFocus.current] : null;
    if (button && !button.disabled) {
      button.focus();
    } else if (returnFocus.current) {
      // The shared select turns enabled one render after its prop does; focus has to wait for it.
      requestAnimationFrame(() => focusField(sceneSelectId));
    }
    returnFocus.current = null;
  }, [sceneSelectId, templateAction]);
  const closeTemplates = () => {
    returnFocus.current = templateAction === "add" ? "add" : "template";
    setTemplateAction(null);
  };
  const confirmTemplate = (preset: BoothSceneDraft) => {
    if (templateAction === "add" && preset.artwork.kind === "bundled") {
      addScene({ ...preset, artworkUrl: BOOTH_ARTWORK_URLS[preset.artwork.key] });
    } else {
      applyTemplate(preset);
    }
    returnFocus.current = templateAction === "add" ? "scene" : "template";
    setTemplateAction(null);
  };
  const confirmNewDestination = async (destination: NewDestination) => {
    const failure = await createDestination(destination);
    if (!failure) {
      returnFocus.current = "scene";
      setTemplateAction(null);
    }
    return failure;
  };
  const discardEdits = () => {
    setTemplateAction(null);
    loadLatest();
  };
  const editingScene = selected && templateAction !== "add";
  const publishHintId = useId();
  const publishHint = publishHintFor({ conflict, dirty: draft.dirty, unpublished });

  return (
    <Panel
      action={<Badge label={draftStatus.label} tone={draftStatus.tone} />}
      title="Destination scenes"
    >
      {conflict ? (
        <p
          className="mb-4 rounded-lg border border-portal-attention-line bg-portal-attention-soft px-3 py-2 text-portal-attention text-sm"
          role="alert"
        >
          A newer draft is available. Your unsaved edits are still here.
        </p>
      ) : null}
      <div className="grid @4xl:grid-cols-[minmax(0,1fr)_24rem] @4xl:gap-10 gap-8">
        <PortalForm
          className="min-w-0"
          onSubmit={(event) => {
            if (!templateAction) {
              return save(event);
            }
            event.preventDefault();
          }}
          saving="heldInside"
        >
          <SavingFields className="min-w-0 space-y-5" label="Edit destination scene" saving={busy}>
            <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
              <div className="min-w-0 flex-1 basis-56">
                <Select
                  disabled={busy || templateAction === "add"}
                  id={sceneSelectId}
                  label="Edit scene"
                  onChange={(id: string) => {
                    setTemplateAction(null);
                    selectScene(id);
                  }}
                  options={draft.scenes.map((scene, position) => ({
                    label: `${position + 1}. ${scene.title.en || "New scene"}${scene.visible ? "" : " (hidden)"}`,
                    value: scene.id,
                  }))}
                  value={selected?.id ?? ""}
                />
              </div>
              <SceneNavigation
                disabled={templateAction === "add"}
                index={index}
                next={() => {
                  setTemplateAction(null);
                  nextScene();
                }}
                previous={() => {
                  setTemplateAction(null);
                  previousScene();
                }}
                total={draft.scenes.length}
              />
              <Button
                aria-expanded={templateAction === "add"}
                disabled={draft.scenes.length >= 24}
                onClick={() => setTemplateAction("add")}
                ref={addButton}
                type="button"
                variant="outline"
              >
                Add destination
              </Button>
            </div>
            {draft.scenes.length >= 24 ? <FormNote>24-scene limit reached.</FormNote> : null}
            {templateAction === "add" ? (
              <AddDestinationChooser
                apply={confirmTemplate}
                busy={busy}
                cancel={closeTemplates}
                create={confirmNewDestination}
              />
            ) : null}
            {editingScene ? (
              <SelectedSceneFields
                applyTemplate={confirmTemplate}
                busy={busy}
                cancelTemplate={closeTemplates}
                index={index}
                moveScene={moveScene}
                openTemplates={() => setTemplateAction("replace")}
                revision={draft.revision}
                scene={selected}
                scenes={draft.scenes}
                templateAction={templateAction}
                templateButtonRef={templateButton}
                update={update}
                upload={upload}
              />
            ) : null}
          </SavingFields>
          <SceneDraftActions
            busy={busy}
            conflict={conflict}
            dirty={draft.dirty}
            discardEdits={discardEdits}
            publish={publish}
            publishHint={publishHint}
            publishHintId={publishHintId}
            step={step}
            templateAction={templateAction}
            unpublished={unpublished}
          />
        </PortalForm>
        {editingScene ? <EventPhotoBoothPreview scene={selected} /> : null}
      </div>
    </Panel>
  );
}

const AVAILABILITY_CONFIRMATIONS = {
  closed: {
    confirmLabel: "Close booth",
    message: "Guests with the booth link will see that it is closed and can't create new photos.",
    title: "Close the booth?",
  },
  open: {
    confirmLabel: "Open booth",
    message: "Anyone with the booth link can create photos until you close it.",
    title: "Open the booth?",
  },
} as const;

function BoothStatus({
  busy,
  requestToggle,
  state,
  step,
}: {
  busy: boolean;
  requestToggle: () => void;
  state: BoothManagementState;
  step: NextStep;
}) {
  const open = state.availability === "open";
  return (
    <div className="portal-list-head flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
      <div className="min-w-0">
        <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="portal-page-title font-heading font-semibold text-brand-dark">
            Event Photo Booth
          </h2>
          <Badge label={open ? "Open" : "Closed"} tone={open ? "green" : "gray"} />
        </div>
        {open ? null : <p className={META}>Admins and Directors can try the booth while closed.</p>}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <a className="portal-outline-btn" href="/photo-booth" rel="noopener" target="_blank">
          View booth<span className="sr-only"> in a new tab</span>
        </a>
        <Button
          disabled={busy}
          onClick={requestToggle}
          type="button"
          variant={step === "open" ? "primary" : "outline"}
        >
          {open ? "Close booth" : "Open booth"}
        </Button>
      </div>
    </div>
  );
}

function BoothTotals({ metrics }: { metrics: BoothManagementState["metrics"] }) {
  return (
    <Panel
      subtitle="These count presses, not people. A press on Share does not prove that the photo was shared."
      title="Event totals"
    >
      <PortalFigureStrip
        figures={BOOTH_METRICS.map((key) => ({
          label: METRIC_LABELS[key],
          value: metrics[key].toLocaleString("en-IN"),
        }))}
      />
    </Panel>
  );
}

export function EventPhotoBoothEditor(props: EventPhotoBoothEditorProps) {
  const { state } = props;
  const editor = useBoothEditor(props);
  const { busy, error, statusMessage, step, toggleAvailability, assign } = editor;
  const { confirm } = usePortalConfirm();
  const requestToggle = async () => {
    const next = state.availability === "open" ? "closed" : "open";
    const confirmed = await confirm(AVAILABILITY_CONFIRMATIONS[next]);
    if (confirmed) {
      await toggleAvailability();
    }
  };

  return (
    <div className="@container grid grid-cols-[minmax(0,1fr)] gap-6 text-brand-dark">
      <div>
        <BoothStatus busy={busy} requestToggle={requestToggle} state={state} step={step} />
        {error ? (
          <p className="portal-form-alert mt-3" role="alert">
            {error}
          </p>
        ) : null}
        <p
          aria-atomic="true"
          className="mt-3 font-medium text-brand-dark text-sm empty:mt-0"
          role="status"
        >
          {statusMessage}
        </p>
      </div>
      <BoothTotals metrics={state.metrics} />
      <SceneEditor editor={editor} />
      <StaffAssignments busy={busy} change={assign} props={props} />
    </div>
  );
}
