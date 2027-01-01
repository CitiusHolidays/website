// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { api } from "@convex/_generated/api";
import { useMutation } from "convex/react";
import { useRouter } from "next/navigation";
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { usePortalConfirm } from "@/components/portal/PortalConfirmDialog";
import { usePortalToast } from "@/components/portal/PortalToast";
import { PortalViewToggle } from "@/components/portal/PortalViewToggle";
import {
  type RecordAction,
  RecordHeader,
  RecordPageHead,
  RecordTitle,
} from "@/components/portal/record/RecordDocument";
import { type SaveState, SaveText } from "../travellerApp/SaveText";
import { OFFLINE_MESSAGE } from "../travellerApp/useOffline";
import { ChoiceHead, useVersionChoice } from "../travellerApp/VersionChoice";
import { DestinationPageLoading } from "./DestinationPageLoading";
import { DESTINATION_PAGES, type Guide, guideHref, tripsLabel } from "./destinationWords";
import { GuideFields } from "./GuideFields";
import { GoneNotice, GuideNotices } from "./GuideNotices";
import { GuidePhone } from "./GuidePhone";
import { GuidePhotoField } from "./GuidePhotoField";
import { GuideSections } from "./GuideSections";
import type { GuideEditor } from "./guideEditor";
import {
  contentOf,
  differingParts,
  type GuideText,
  matchesHelp,
  type PartKey,
  partName,
  publishProblems,
  textOf,
} from "./guideText";
import { PageState } from "./PageState";
import { PublishGuideDialog } from "./PublishGuideDialog";
import { type GuideDesk, useGuideEditor } from "./useGuideEditor";
import { useGuidePhoto } from "./useGuidePhoto";

const VIEWS = [
  { label: "Edit", value: "edit" },
  { label: "On the phone", value: "phone" },
] as const;

/** Showing the page to travellers and taking it away from them. */
function useShown(guide: Guide, editor: GuideEditor, offline: boolean) {
  const { draft, id, tripCount } = guide;
  const publish = useMutation(api.crm.destinationGuides.publish);
  const { confirm } = usePortalConfirm();
  const toast = usePortalToast();
  const show = async (shown: boolean) => {
    if (offline) {
      throw new Error(OFFLINE_MESSAGE);
    }
    if (shown && !(await editor.flush())) {
      throw new Error("The last changes are not saved yet. Close this to see why.");
    }
    await editor.command((expectedRevision) => publish({ expectedRevision, guideId: id, shown }));
  };
  return {
    publish: async () => {
      await show(true);
      toast.success("Published. Travellers can read it now.");
    },
    takeBack: async () => {
      const taken = await confirm({
        cancelLabel: "Leave it published",
        confirmLabel: "Take it back",
        message: `${tripCount === 0 ? "No trip uses it now." : `Travellers on ${tripsLabel(guide)} stop seeing it straight away.`} Its text stays here as a draft.`,
        onConfirm: () => show(false),
        title: `Take ${draft.title} back from travellers?`,
      });
      if (taken) {
        toast.success("Taken back. It is a draft again.");
      }
    },
  };
}

/** The way back, whether travellers have this text, how far it is saved, and the button to publish it. */
function GuideHead({
  actions,
  choice,
  differs,
  gone,
  onPublish,
  publishedAt,
  save: ownSave,
  title,
}: {
  actions: RecordAction[];
  /** Takes the place of publishing and saving while a choice between two versions comes first. */
  choice: ReturnType<typeof useVersionChoice> | null;
  /** The text here is not what travellers read. */
  differs: boolean;
  gone: boolean;
  onPublish: () => Promise<void>;
  publishedAt: Guide["publishedAt"];
  save?: SaveState;
  title: string;
}) {
  const publish = {
    id: "publish",
    label: publishedAt === null ? "Publish" : "Publish again",
    onSelect: onPublish,
  };
  // Choosing comes first, and a phone has no room for a second sentence beside it.
  const { main, save } = choice ?? { main: publish, save: ownSave };
  return (
    <RecordPageHead>
      <RecordHeader
        actions={actions}
        area="Destination pages"
        areaHref={DESTINATION_PAGES}
        code={title}
        edited={save ? <SaveText save={save} /> : undefined}
        main={gone ? null : main}
        noun="destination page"
        state={
          gone ? undefined : (
            <PageState guide={{ hasUnpublishedChanges: differs && !choice, publishedAt }} />
          )
        }
      />
    </RecordPageHead>
  );
}

/** Text whose page someone removed becomes a page of its own, at its own address. */
function useKeepAsNew(editor: GuideEditor, offline: boolean) {
  const router = useRouter();
  const saveDraft = useMutation(api.crm.destinationGuides.saveDraft);
  /** The text is saved again, and its address is on its way. */
  const [moved, setMoved] = useState(false);
  const keep = async () => {
    if (offline) {
      throw new Error(OFFLINE_MESSAGE);
    }
    const content = contentOf(editor.getState().text);
    const { id } = await saveDraft({ content, expectedRevision: 0 });
    setMoved(true);
    editor.discard();
    router.push(guideHref(id));
  };
  return { keep, moved };
}

/** What can be done with the page and its photo, besides publishing. */
function menuOf(
  { photo, published }: Pick<Guide, "photo" | "published">,
  {
    movePoint,
    remove,
    removePhoto,
    takeBack,
  }: {
    movePoint: () => void;
    remove: RecordAction;
    removePhoto: () => Promise<void>;
    takeBack: () => Promise<void>;
  }
) {
  const actions: RecordAction[] = [];
  if (photo) {
    actions.push(
      { id: "point", label: "Move the photo's point", onSelect: movePoint },
      { id: "photo", label: "Remove the photo", onSelect: removePhoto }
    );
  }
  if (published) {
    actions.push({ id: "back", label: "Take it back to draft", onSelect: takeBack });
  }
  return [...actions, remove];
}

/**
 * The sections that are open, and the way to publishing. Something travellers must be told and nobody
 * wrote yet is asked for at its own field, and only then comes the question whether to publish.
 */
function usePublishing(text: GuideText, onMissing: () => void) {
  const [open, setOpen] = useState<ReadonlySet<PartKey>>(new Set());
  const [publishing, setPublishing] = useState(false);
  /** Somebody pressed Publish, so what is missing is said at its field. */
  const [asked, setAsked] = useState(false);
  /** The field that takes the focus once its section is open. */
  const [landing, setLanding] = useState<{ field: string } | null>(null);
  useEffect(() => {
    if (landing) {
      document.querySelector<HTMLElement>(`[data-field-key="${landing.field}"]`)?.focus();
    }
  }, [landing]);
  const missing = publishProblems(text);
  return {
    ask: () => {
      const [first] = missing;
      setAsked(first !== undefined);
      if (first) {
        onMissing();
        setOpen((now) => new Set(now).add(first.part));
        setLanding({ field: first.field });
      } else {
        setPublishing(true);
      }
    },
    close: () => setPublishing(false),
    missing: asked ? missing : [],
    open,
    publishing,
    toggle: (part: PartKey) =>
      setOpen((now) => {
        const next = new Set(now);
        if (!next.delete(part)) {
          next.add(part);
        }
        return next;
      }),
  };
}

type Publishing = ReturnType<typeof usePublishing>;

/** Everything there is to write, under what needs a decision first. */
function Writing({
  className,
  desk: { editor, problems, setInside, state },
  guide,
  notice,
  noticeRef,
  photo,
  publishing: { missing, open, toggle },
}: {
  className: string;
  desk: GuideDesk;
  guide: Guide;
  /** Takes the place of what the editor itself has to say. */
  notice: ReactNode;
  noticeRef: RefObject<HTMLDivElement | null>;
  photo: ReactNode;
  publishing: Publishing;
}) {
  const fieldsRef = useRef<HTMLDivElement>(null);
  const messages = new Map([...missing, ...problems].map(({ field, message }) => [field, message]));
  const messageOf = (field: string) => messages.get(field) ?? "";
  const { text } = state;
  return (
    <div
      className={`@container/fields min-w-0 outline-none ${className}`}
      ref={fieldsRef}
      tabIndex={-1}
    >
      <div className="not-empty:mb-5">
        {notice ?? (
          <GuideNotices
            editor={editor}
            noticeRef={noticeRef}
            onChosen={() => fieldsRef.current?.focus({ preventScroll: true })}
            state={state}
          />
        )}
      </div>
      {photo}
      <GuideFields
        editor={editor}
        help={matchesHelp(text, guide)}
        messageOf={messageOf}
        onInside={setInside}
        text={text}
      />
      <GuideSections
        checker={guide.draft.visa}
        editor={editor}
        messageOf={messageOf}
        onInside={setInside}
        onToggle={toggle}
        open={open}
        problems={problems}
        published={guide.published?.visa}
        sections={text.sections}
        visa={text.visa}
      />
    </div>
  );
}

/**
 * One destination page, written once for every trip that goes there. It saves by itself as a draft;
 * travellers read the published text until it is published again.
 */
export function DestinationEditor({
  gone = null,
  guide,
  remove,
}: {
  /** Set once someone removed the page: what to show, unless text here would be lost. */
  gone?: ReactNode;
  guide: Guide;
  remove: RecordAction;
}) {
  const desk = useGuideEditor(guide, gone !== null);
  const { editor, offline, state } = desk;
  const { text, unsaved } = state;
  const { keep, moved } = useKeepAsNew(editor, offline);
  const photo = useGuidePhoto(guide);
  const { publish, takeBack } = useShown(guide, editor, offline);
  const [view, setView] = useState<"edit" | "phone">("edit");
  const publishing = usePublishing(text, () => setView("edit"));
  const noticeRef = useRef<HTMLDivElement>(null);
  const choice = useVersionChoice(noticeRef, () => setView("edit"));
  const choosing = state.clash !== null;
  if (moved) {
    return <DestinationPageLoading />;
  }
  if (gone && !unsaved) {
    return gone;
  }
  const title = text.title.trim() || guide.draft.title;
  const published = guide.published ? textOf(guide.published) : null;
  /** What is left of the page on the server: nothing, once it is gone. */
  const there = gone ? { photo: null, published: null } : guide;
  const actions = menuOf(there, {
    movePoint: () => {
      setView("edit");
      photo.setMoving(true);
    },
    remove,
    removePhoto: photo.remove,
    takeBack,
  });
  return (
    <div className="@container/part" data-testid="destination-page">
      <ChoiceHead choosing={choosing}>
        <GuideHead
          actions={gone ? [] : actions}
          choice={choosing ? choice : null}
          differs={published !== null && differingParts(published, text).length > 0}
          gone={gone !== null}
          onPublish={async () => {
            // Without a line a save has no end to wait for. The question says what is in the way.
            if (!offline) {
              await editor.flush();
            }
            publishing.ask();
          }}
          publishedAt={guide.publishedAt}
          save={desk.save(({ part }) => `${partName(text, part)} needs putting right`)}
          title={title}
        />
      </ChoiceHead>
      <div className="@3xl/part:pt-7 pt-6">
        <RecordTitle title={title} />
        <div className="mt-3.5 @[44rem]/part:hidden">
          <PortalViewToggle
            fill
            label={`${title}: edit it or see it on the phone`}
            onChange={setView}
            options={VIEWS}
            value={view}
          />
        </div>
        <div className="mt-5 grid @[44rem]/part:grid-cols-[minmax(0,1fr)_16.75rem] @[64rem]/part:grid-cols-[minmax(0,1fr)_19rem] grid-cols-1 gap-8">
          <Writing
            className={view === "phone" ? "@max-[44rem]/part:hidden" : ""}
            desk={desk}
            guide={guide}
            notice={gone ? <GoneNotice onKeep={keep} /> : null}
            noticeRef={noticeRef}
            photo={
              gone ? null : (
                <GuidePhotoField
                  desk={photo.desk}
                  fileRef={photo.fileRef}
                  moving={photo.moving}
                  name={title}
                  onChoose={photo.choose}
                  onMoving={photo.setMoving}
                  photo={guide.photo}
                  pointRef={photo.pointRef}
                  rowRef={photo.rowRef}
                />
              )
            }
            publishing={publishing}
          />
          <section
            aria-label="On the phone"
            className={`@[44rem]/part:sticky @[44rem]/part:top-[calc(var(--portal-chrome-height)+5rem)] self-start @max-[44rem]/part:justify-self-center ${view === "edit" ? "@max-[44rem]/part:hidden" : ""}`}
          >
            <GuidePhone photo={there.photo} published={there.published} text={text} />
          </section>
        </div>
      </div>
      <PublishGuideDialog
        draft={text}
        name={title}
        onClose={publishing.close}
        onPublish={async () => {
          await publish();
          publishing.close();
        }}
        open={publishing.publishing && !gone}
        published={published}
        trips={guide}
        waiting={unsaved}
      />
    </div>
  );
}
