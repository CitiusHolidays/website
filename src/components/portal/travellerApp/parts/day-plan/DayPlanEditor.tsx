// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { api } from "@convex/_generated/api";
import { useMutation } from "convex/react";
import { type ReactNode, type RefObject, useRef, useState } from "react";
import { usePortalConfirm } from "@/components/portal/PortalConfirmDialog";
import { usePortalToast } from "@/components/portal/PortalToast";
import { PortalViewToggle } from "@/components/portal/PortalViewToggle";
import type { RecordAction } from "@/components/portal/record/RecordDocument";
import { formatDisplayDate } from "@/lib/formatDate";
import { PartFrame } from "../../PartFrame";
import { type PlanReading, PlanState, VersionToggle } from "../../PlanVersions";
import { usePartPlace } from "../../partPlace";
import { BoardView } from "./BoardView";
import { ConflictNotice } from "./ConflictNotice";
import { DayPlanScreen } from "./DayPlanScreen";
import { DaysView } from "./DaysView";
import type { DayPlanAddress } from "./dayPlanAddress";
import type { DragParts } from "./dragParts";
import { GroupSwitch } from "./GroupSwitch";
import { PlanStatus, SaveTrouble, UndoButtons } from "./PlanStatus";
import { PublishDialog } from "./PublishDialog";
import { type PlanDesk, planKey, type ServerPlan } from "./planDesk";
import type { PlanEditor } from "./planEditor";
import { countStops, planFromDates, planFromDays } from "./planEdits";
import { readersOf } from "./planWords";
import { SourceText } from "./SourceText";
import { StartPlanDialog } from "./StartPlanDialog";
import { type ShownPlan, saveState, screenDay } from "./shownPlan";
import { type PlanHands, type PlanPlace, usePlanHands } from "./usePlanHands";

/** Commands on the plan as a whole. The server has the last word on each, and its answer is shown. */
function usePlanCommands(
  shown: ShownPlan,
  editor: PlanEditor | null,
  plans: readonly ServerPlan[]
) {
  const { jobCardId } = usePartPlace();
  const publishDraft = useMutation(api.crm.dayPlans.publish);
  const discardDraft = useMutation(api.crm.dayPlans.discardDraft);
  const returnToTripPlan = useMutation(api.crm.dayPlans.returnToTripPlan);
  const { confirm } = usePortalConfirm();
  const toast = usePortalToast();
  const { server } = shown;
  const readers = readersOf(server, plans);

  return {
    publish: async (changeNote: string) => {
      if (!(editor && (await editor.flush()))) {
        throw new Error("The last changes are not saved yet. Close this to see why.");
      }
      await editor.end(async (draft) => {
        if (!draft) {
          throw new Error("There is no draft to publish yet.");
        }
        const { version } = await publishDraft({
          changeNote: changeNote || undefined,
          draftId: draft.id,
          expectedRevision: draft.revision,
        });
        toast.success(`Version ${version} is published. Travellers can read it now.`);
      });
    },
    returnToTrip: async () => {
      await confirm({
        cancelLabel: "Keep its own plan",
        confirmLabel: "Go back to the trip's plan",
        losesWork: true,
        message: `${readers} read the trip's plan from then on, and get every new version of it. Nobody reads ${server.groupCode}'s own plan any more.`,
        onConfirm: async () => {
          await returnToTripPlan({
            expectedVersion: server.published?.version ?? 0,
            jobCardId,
            travelBatchId: server.travelBatchId ?? "",
          });
          toast.success(`${server.groupCode} reads the trip's plan again.`);
        },
        title: `Go back to the trip's plan for ${server.groupCode}?`,
      });
    },
    throwAway: async () => {
      await confirm({
        cancelLabel: "Keep the draft",
        confirmLabel: "Throw the draft away",
        losesWork: true,
        message: server.published
          ? `Everything written since version ${server.published.version} goes. Travellers keep reading that version.`
          : `Everything written here goes${shown.draftText ? ", with the text from before day plans" : ""}. Travellers have read none of it.`,
        onConfirm: async () => {
          await editor?.end(async (draft) => {
            if (draft) {
              await discardDraft({ draftId: draft.id, expectedRevision: draft.revision });
            }
          });
        },
        title: "Throw this draft away?",
      });
    },
  };
}

function tripChips({ travelEndDate, travellerCount, travelStartDate }: ServerPlan) {
  const dates = [travelStartDate, travelEndDate]
    .filter(Boolean)
    .map((day) => formatDisplayDate(day));
  return [
    ...(dates.length > 0 ? [{ id: "dates", label: dates.join(" – ") }] : []),
    ...(travellerCount === null
      ? []
      : [{ id: "travellers", label: `${travellerCount} travelling` }]),
  ];
}

/** The old text or the proposal's, to write the days from. */
function sourceFor({ draftText, plan, published, text }: ShownPlan, proposalText: string) {
  if (draftText) {
    return {
      help: "This draft is from before day plans. Write it out in the days: nothing is read out of it for you. It stays here until you publish.",
      text: draftText,
      title: "Text of the draft",
    };
  }
  if (text !== null) {
    return {
      help: "This text is from before day plans. Travellers read it until you publish the days.",
      text,
      title: "What travellers read now",
    };
  }
  return published === null && proposalText.trim() && plan.days.length > 0
    ? {
        help: "Stays beside you while you fill the days. Nothing is read out of it for you.",
        text: proposalText,
        title: "Text in the proposal",
      }
    : null;
}

/**
 * The text to write from stands beside days with nothing in them. Once there are stops the phone says
 * more, and the text is opened from the menu. A draft's own old text is there each time the plan is
 * opened, because publishing takes it away.
 */
function useSource(shown: ShownPlan, proposalText: string) {
  const [open, setOpen] = useState(shown.draftText !== null || countStops(shown.plan.days) === 0);
  const source = sourceFor(shown, proposalText);
  const editing = shown.editing !== null;
  const actions: RecordAction[] =
    source && editing && !open
      ? [{ id: "source", label: `Show: ${source.title}`, onSelect: () => setOpen(true) }]
      : [];
  return {
    actions,
    beside: open && editing ? source : null,
    /** Read-only, the text is the plan itself. */
    inPlace: editing ? null : source,
    setOpen,
  };
}

type Commands = ReturnType<typeof usePlanCommands>;

/** The one filled button: start writing, or look at the draft and publish it. */
function mainAction(
  { editing, follows, reading }: ShownPlan,
  { edit, review }: { edit: () => void; review: () => Promise<void> }
): RecordAction | null {
  if (!(follows || editing)) {
    return { id: "edit", label: "Edit the plan", onSelect: edit };
  }
  return reading === "draft" && !editing?.theirs
    ? { id: "publish", label: "Review and publish", onSelect: review }
    : null;
}

function menuActions({ editing, reading, server }: ShownPlan, commands: Commands) {
  const actions: RecordAction[] = [];
  if (editing && reading === "draft") {
    actions.push({
      danger: true,
      id: "throw-away",
      label: "Throw the draft away",
      onSelect: commands.throwAway,
    });
  }
  if (server.travelBatchId && server.published) {
    actions.push({
      danger: true,
      id: "return",
      label: "Go back to the trip's plan",
      onSelect: commands.returnToTrip,
    });
  }
  return actions;
}

function Standing({ reading, server: { published } }: ShownPlan) {
  return (
    <>
      <PlanState reading={reading} />
      {reading === "published" && published ? (
        <span className="tabular-nums">
          Version {published.version}, {formatDisplayDate(published.updatedAt)}
        </span>
      ) : null}
    </>
  );
}

/** What the traveller's phone shows of this plan: the draft on screen, or the published one. */
function PlanPhone({
  dayKey,
  reading,
  shown,
}: {
  dayKey: string | null;
  reading: PlanReading;
  shown: ShownPlan;
}) {
  const { changeNote, editing, plan, published, server, text } = shown;
  const draft = editing !== null && (reading === "draft" || !server.published);
  const caption = server.travelBatchId ? `What travellers in ${server.groupCode} read.` : undefined;
  if (draft) {
    return <DayPlanScreen caption={caption} day={screenDay(plan, dayKey)} />;
  }
  return (
    <DayPlanScreen
      caption={caption}
      changed={changeNote}
      day={text === null ? screenDay(published, dayKey) : null}
      text={text}
    />
  );
}

const VIEWS = [
  { label: "Days", value: "days" },
  { label: "Board", value: "board" },
] as const;

/** The two readings of the plan. On a phone there is one, so there is nothing to choose. */
function PlanViews({
  address: { compareTrip, roomForBoard, setCompareTrip, view },
  canCompare,
  onView,
}: {
  address: DayPlanAddress;
  /** The trip has a plan to stand under this group's. */
  canCompare: boolean;
  onView: (view: DayPlanAddress["view"]) => void;
}) {
  return roomForBoard ? (
    <>
      {canCompare && view === "board" ? (
        <button
          className="portal-quiet-btn text-sm!"
          onClick={() => setCompareTrip(!compareTrip)}
          type="button"
        >
          {compareTrip ? "Hide the trip's plan" : "Show the trip's plan"}
        </button>
      ) : null}
      <PortalViewToggle
        label="How the plan is shown"
        onChange={onView}
        options={VIEWS}
        value={view}
      />
    </>
  ) : null;
}

/** Above the days: what travellers read, what stops a save, and the steps back and forward. */
function PlanHead({
  editor,
  hands,
  noticeRef,
  onReview,
  onStart,
  openStopId,
  plans,
  shown,
  views,
}: {
  editor: PlanEditor | null;
  hands: PlanHands;
  noticeRef: RefObject<HTMLDivElement | null>;
  onReview: () => void;
  onStart: () => void;
  openStopId: string | null;
  plans: readonly ServerPlan[];
  shown: ShownPlan;
  views: ReactNode;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  return (
    <>
      <div
        className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-brand-border border-b pb-4 outline-none"
        ref={rowRef}
        tabIndex={-1}
      >
        <div className="min-w-0 flex-1 basis-56">
          <PlanStatus onReview={onReview} onStart={onStart} plans={plans} shown={shown} />
          {editor ? (
            <SaveTrouble
              editor={editor}
              onOpenStop={hands.goTo}
              openStopId={openStopId}
              shown={shown}
            />
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          {editor ? <UndoButtons editor={editor} shown={shown} /> : null}
          {views}
        </div>
      </div>
      {shown.editing?.theirs && editor ? (
        <div className="pt-4">
          <ConflictNotice
            editing={shown.editing}
            editor={editor}
            noticeRef={noticeRef}
            onChosen={() => rowRef.current?.focus({ preventScroll: true })}
          />
        </div>
      ) : null}
    </>
  );
}

type Source = ReturnType<typeof useSource>;

/** The days in the view that was chosen, with the text they are written from beside them. */
function PlanDays({
  beside,
  board,
  compareWith,
  drag,
  hands: hand,
  inPlace,
  onEditDay,
  onHideSource,
  place,
  plans,
  shown,
  toDayHead,
}: Pick<Source, "beside" | "inPlace"> & {
  board: boolean;
  /** The trip's plan, to stand under a group's on the board. */
  compareWith: ShownPlan | null;
  drag: DragParts | null;
  hands: PlanHands;
  onEditDay: (dayKey: string) => void;
  onHideSource: () => void;
  place: PlanPlace;
  plans: readonly ServerPlan[];
  shown: ShownPlan;
  toDayHead: boolean;
}) {
  const hands = shown.editing ? hand : null;
  if (inPlace) {
    return (
      <div className="pt-5">
        <SourceText {...inPlace} onHide={null} />
      </div>
    );
  }
  if (board) {
    return (
      <BoardView
        beside={
          beside ? (
            <div className="pt-3.5 pl-6">
              <SourceText {...beside} hideLabel="Hide the text" onHide={onHideSource} />
            </div>
          ) : null
        }
        drag={drag}
        goTo={hand.goTo}
        hands={hands}
        onEditDay={onEditDay}
        place={place}
        plans={plans}
        shown={shown}
        trip={compareWith}
      />
    );
  }
  return (
    <div className="@container/write pt-5">
      <div
        className={
          beside ? "grid @[56rem]/write:grid-cols-[minmax(0,1fr)_19rem] grid-cols-1 gap-8" : ""
        }
      >
        {beside ? (
          <div className="@[56rem]/write:order-last">
            <SourceText {...beside} onHide={onHideSource} />
          </div>
        ) : null}
        <div className="min-w-0">
          <DaysView
            drag={drag}
            hands={hands}
            onOpenDay={hand.goTo}
            place={place}
            shown={shown}
            toDayHead={toDayHead}
          />
        </div>
      </div>
    </div>
  );
}

/** The whole page of the day plan: one plan, written, corrected and published. */
export function DayPlanEditor({
  address,
  desk,
  drag,
  offline,
  onOpenGroup,
  place,
  plans,
  proposalText,
  setPlace,
  shown,
  trip,
}: {
  address: DayPlanAddress;
  desk: PlanDesk;
  drag: DragParts | null;
  offline: boolean;
  onOpenGroup: (key: string) => void;
  place: PlanPlace;
  plans: readonly ServerPlan[];
  proposalText: string;
  setPlace: (place: PlanPlace) => void;
  shown: ShownPlan;
  /** The trip's plan: a group's own can start from it, and is compared with it. */
  trip: ShownPlan;
}) {
  const [dialog, setDialog] = useState<"publish" | "start" | null>(null);
  const [note, setNote] = useState("");
  const [phoneReading, setPhoneReading] = useState<PlanReading>("draft");
  const { editing, server, text } = shown;
  const editor = editing ? desk.editor(planKey(server)) : null;
  const commands = usePlanCommands(shown, editor, plans);
  const hands = usePlanHands({ editor, place, setPlace });
  const noticeRef = useRef<HTMLDivElement>(null);

  const { actions, beside, inPlace, setOpen: setSourceOpen } = useSource(shown, proposalText);
  const [toDayHead, setToDayHead] = useState(false);
  const board = address.view === "board";
  const canCompare = server.travelBatchId !== null && !shown.follows && trip.plan.days.length > 0;
  const showView = (view: DayPlanAddress["view"], toHead = false) => {
    setToDayHead(toHead);
    address.setView(view);
  };
  const closeDialog = () => setDialog(null);
  const edit = () => {
    if (server.published) {
      desk.start(
        server,
        text === null
          ? planFromDays(server.published)
          : planFromDates(server.travelStartDate, server.travelEndDate)
      );
    }
  };
  const review = async () => {
    await editor?.flush();
    setDialog("publish");
  };

  return (
    <PartFrame
      actions={[...actions, ...menuActions(shown, commands)]}
      chips={tripChips(server)}
      choosing={Boolean(editing?.theirs)}
      main={mainAction(shown, { edit, review })}
      noticeRef={noticeRef}
      phone={
        board || beside ? undefined : (
          <PlanPhone dayKey={place.dayKey} reading={phoneReading} shown={shown} />
        )
      }
      phoneSwitch={
        editing && server.published && !board ? (
          <VersionToggle onChange={setPhoneReading} value={phoneReading} />
        ) : undefined
      }
      save={saveState(editing, offline)}
      state={<Standing {...shown} />}
      tools={<GroupSwitch onChange={onOpenGroup} plans={plans} value={planKey(server)} />}
    >
      <PlanHead
        editor={editor}
        hands={hands}
        noticeRef={noticeRef}
        onReview={review}
        onStart={() => setDialog("start")}
        openStopId={place.stopId}
        plans={plans}
        shown={shown}
        views={
          text === null || editing ? (
            <PlanViews address={address} canCompare={canCompare} onView={showView} />
          ) : null
        }
      />
      <PlanDays
        beside={beside}
        board={board}
        compareWith={canCompare && address.compareTrip ? trip : null}
        drag={drag}
        hands={hands}
        inPlace={inPlace}
        onEditDay={(dayKey) => {
          hands.goTo(dayKey);
          showView("days", true);
        }}
        onHideSource={() => setSourceOpen(false)}
        place={place}
        plans={plans}
        shown={shown}
        toDayHead={toDayHead}
      />
      <PublishDialog
        note={note}
        onClose={closeDialog}
        onNote={setNote}
        onPublish={async (words) => {
          await commands.publish(words);
          setNote("");
          closeDialog();
        }}
        open={dialog === "publish"}
        plans={plans}
        shown={shown}
      />
      {server.travelBatchId ? (
        <StartPlanDialog
          group={server}
          onClose={closeDialog}
          onStart={(from) => {
            desk.start(server, from, { save: true });
            setSourceOpen(countStops(from.days) === 0);
            closeDialog();
          }}
          open={dialog === "start"}
          plans={plans}
          tripPlan={trip.published ?? trip.plan}
        />
      ) : null}
    </PartFrame>
  );
}
