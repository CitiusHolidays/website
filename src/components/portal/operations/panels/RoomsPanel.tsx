"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { type ChangeEvent, useState } from "react";
import { usePortalConfirm } from "@/components/portal/PortalConfirmDialog";
import { PortalSearchField } from "@/components/portal/PortalSearchField";
import { usePortalToast } from "@/components/portal/PortalToast";
import { SavingFields } from "@/components/portal/SavingFields";
import { Button } from "@/components/ui/application-button";
import { Select } from "@/components/ui/application-select";
import {
  dayRange,
  personName,
  plural,
  tripName,
  tripSteps,
  tripThing,
} from "@/lib/portal/tripNeeds";
import { partsInTurn, StoppedHalfWay } from "../inTurn";
import { noteManyChange } from "../manyChange";
import { mayChangeHotel } from "../offered";
import { useOperations } from "../operationsContext";
import { useAskMany } from "../useAskMany";
import { useTripHotels } from "../useHotels";
import { useStaffId } from "../useStaffId";
import {
  PanelBody,
  PanelMessage,
  Problem,
  Progress,
  type TripPanelProps,
  useSave,
  useShownPart,
} from "./panelParts";
import { roomCountWords } from "./roomWords";

type Rooms = NonNullable<FunctionReturnType<typeof api.crm.rooms.getTripRooms>>;
type RoomGroup = Rooms["groups"][number];
type Room = RoomGroup["rooms"][number];
type Waiting = RoomGroup["waiting"][number];
type RoomChoice = FunctionArgs<typeof api.crm.rooms.moveToRoom>["to"];

const WHY_WAITING = {
  age_not_recorded: "Their age is not recorded",
  automatic_rooms_off: "No room yet",
  being_placed: "Getting a room now",
  child_has_single_room: "A child cannot have a single room",
  child_without_guardian: "A child without a guardian on the trip",
  companion_to_check: "Travels with somebody. Say whether they share",
  family_too_big_for_room: "The family does not fit in one room",
  gender_not_recorded: "Man or woman is not recorded",
  guardian_in_single_room: "The guardian has a single room",
  guardian_not_in_group: "The guardian is in another group",
  guardian_set_by_staff: "The guardian's room was set by hand",
  left_out_by_staff: "Taken out of a room by hand",
  no_hotel: "Waiting for a hotel",
  nobody_to_share_with: "Nobody to share with",
  room_type_for_child: "The kind of room does not fit a child",
  too_many_people: "Too many people on this trip to fill the rooms",
  waits_for_button: "No room yet",
} satisfies Record<Waiting["reason"], string>;

/** Who the screen shows in a room. When others are in it by now, the server saves nothing and says who. */
const seenIn = (room: Room) => room.people.map(({ id }) => id);

/** What a whole room can be. "Child with Bed" is how one child sleeps in it. */
const ROOM_KINDS = ["Single", "Twin", "Double", "Triple", "Family Room"] as const;

interface Moving {
  id: Id<"travellers">;
  isMinor: boolean | null;
  name: string;
  room: string;
}

function HotelLines({ trip }: Pick<TripPanelProps, "trip">) {
  const { open, reader } = useOperations();
  const hotels = useTripHotels(trip.jobCardId)?.filter(
    ({ travelBatchId }) =>
      !(travelBatchId && trip.travelBatchId) || travelBatchId === trip.travelBatchId
  );
  return (
    <section>
      <h4 className="ops-sub">Hotels</h4>
      {hotels?.length ? (
        <ul className="ops-names">
          {hotels.map((hotel) => (
            <li key={hotel.id}>
              <span className="min-w-0">
                <b>{hotel.name}</b>
                <span className="ops-small">
                  {[
                    hotel.city,
                    hotel.checkInDate ? dayRange(hotel.checkInDate, hotel.checkOutDate) : "",
                    hotel.specialInstructions,
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </span>
              </span>
              {reader.canEdit && mayChangeHotel(trip, hotel) ? (
                <Button
                  aria-label={`Change ${hotel.name}`}
                  onClick={() => open(tripThing("hotel", trip, hotel.id))}
                  type="button"
                  variant="small"
                >
                  Change
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="ops-why">No hotel yet.</p>
      )}
      {reader.canEdit && mayChangeHotel(trip, trip) ? (
        <Button
          className="mt-3"
          onClick={() => open(tripThing("hotel", trip, "new"))}
          type="button"
          variant="outline"
        >
          Add a hotel
        </Button>
      ) : null}
    </section>
  );
}

/** A kind nobody recorded is a guess, and says so, as the rooming sheet does. */
const kindWords = ({ kind, kindConfirmed }: Room) =>
  kindConfirmed ? kind : `${kind}, not confirmed`;

/** As many as the server confirms in one call. */
const KINDS_AT_ONCE = 500;

/** People made from a passport have no recorded kind of room. One press says the guess is right. */
function ConfirmKinds({
  groups,
  jobCardId,
}: {
  groups: readonly RoomGroup[];
  jobCardId: Id<"jobCards">;
}) {
  const { finish, reader, thing } = useOperations();
  const confirmRoomTypes = useMutation(api.crm.rooms.confirmRoomTypes);
  const save = useSave("The kinds of room");
  const ask = useAskMany();
  const staffId = useStaffId();
  // The press is for the whole trip, so everybody of it is counted, whatever group is open.
  const guessed = groups
    .flatMap(({ rooms, waiting }) => [...rooms.flatMap(({ people }) => people), ...waiting])
    .filter(({ roomTypeConfirmed }) => !roomTypeConfirmed);
  if (guessed.length === 0) {
    return null;
  }
  const kinds = [...new Set(guessed.map(({ roomType }) => roomType.toLowerCase()))].join(" or ");
  const howMany = plural(guessed.length, "person", "people");
  const send = async () => {
    const agreed = await ask(guessed.length, {
      confirmLabel: "Confirm",
      message: `${howMany} are then recorded as ${kinds}. You can take it back above the people of the trip.`,
      title: `Right for ${howMany}?`,
    });
    if (!agreed) {
      return;
    }
    // Only the people of this question, with the kind it named for them.
    const shown = guessed.map(({ id, roomType }) => ({ id, roomType }));
    let reached = 0;
    const isSaved = await save.run(async (onStep) => {
      reached = await noteManyChange(
        {
          by: staffId,
          field: "roomType",
          label: "Kind of room confirmed",
          people: shown.map(({ id }) => id),
          value: null,
        },
        (press, onReached) =>
          partsInTurn(
            shown,
            KINDS_AT_ONCE,
            async (people) => {
              const { travellerIds } = await confirmRoomTypes({ jobCardId, people, press });
              onReached(travellerIds);
            },
            onStep
          )
      );
    });
    if (isSaved) {
      const isAll = reached === shown.length;
      finish({
        message: `The kind of room is confirmed for ${isAll ? "everybody" : plural(reached, "person", "people")}.`,
        next: thing?.key,
      });
    }
  };
  return (
    <div className="ops-notice" data-quiet="true">
      <span>
        The kind of room is not confirmed for {howMany}. The CRM assumes {kinds}.
      </span>
      {reader.canEdit ? (
        <Button className="ops-link" disabled={save.busy} onClick={send} type="button">
          Confirm for everybody
        </Button>
      ) : null}
      <Problem>{save.problem}</Problem>
    </div>
  );
}

/** Every bed is taken. A child may still get the extra bed beside a guardian, which the server decides. */
const isFull = ({ beds, people }: Room, { isMinor }: Moving) =>
  people.length > beds || (people.length === beds && isMinor !== true);

/** From this many cards on, somebody looks for a person or a room by its name. */
const SEARCHED_FROM = 12;

function RoomCard({
  moving,
  onConfirm,
  onKind,
  onMove,
  onPut,
  room,
}: {
  moving: Moving | null;
  onConfirm: () => void;
  onKind: (kind: string) => void;
  onMove: (person: Moving) => void;
  onPut: () => void;
  room: Room;
}) {
  const { reader } = useOperations();
  if (!reader.canEdit) {
    return (
      <li className="ops-room">
        <b>{room.room}</b>
        {room.people.map(({ fullName, id }) => (
          <span key={id}>{personName(fullName)}</span>
        ))}
        <span className="ops-small">{kindWords(room)}</span>
      </li>
    );
  }
  if (moving && isFull(room, moving)) {
    return (
      <li className="ops-room">
        <b>{room.room}</b>
        {room.people.map(({ fullName, id }) => (
          <span key={id}>{personName(fullName)}</span>
        ))}
        <span className="ops-small">Full</span>
      </li>
    );
  }
  if (moving) {
    return (
      <li>
        <button className="ops-room-target" onClick={onPut} type="button">
          <b>{room.room}</b>
          {room.people.map(({ fullName, id }) => (
            <span key={id}>{personName(fullName)}</span>
          ))}
          <span className="ops-small">Put {moving.name} here</span>
        </button>
      </li>
    );
  }
  return (
    <li className="ops-room" data-look={room.toLookAt || undefined}>
      <b>{room.room}</b>
      {room.people.map(({ extraBed, fullName, id, isMinor }) => (
        <Button
          className="ops-name"
          key={id}
          onClick={() => onMove({ id, isMinor, name: personName(fullName), room: room.room })}
          type="button"
        >
          {personName(fullName)}
          {extraBed ? <span className="ops-small"> on an extra bed</span> : null}
        </Button>
      ))}
      <Select
        aria-label={`Kind of room for ${room.people.map(({ fullName }) => personName(fullName)).join(", ")}`}
        className="portal-input min-h-9 w-full"
        onValueChange={onKind}
        options={[...new Set([room.kind, ...ROOM_KINDS])].map((kind) => ({
          label: kind === room.kind ? kindWords(room) : kind,
          value: kind,
        }))}
        value={room.kind}
      />
      {room.toLookAt ? (
        <>
          <span className="ops-small">Nothing says they belong together.</span>
          <Button
            aria-label={`${room.room} is right`}
            onClick={onConfirm}
            type="button"
            variant="small"
          >
            This is right
          </Button>
        </>
      ) : null}
    </li>
  );
}

/** Where the person who was pressed can go besides the rooms below. */
function MoveChoices({
  busy,
  moving,
  onMove,
  onStop,
}: {
  busy: boolean;
  moving: Moving;
  onMove: (to: RoomChoice) => void;
  onStop: () => void;
}) {
  return (
    <div className="ops-do">
      <Button
        disabled={busy}
        onClick={() => onMove({ kind: "newRoom" })}
        type="button"
        variant="outline"
      >
        A room of their own
      </Button>
      {moving.room ? (
        <Button
          disabled={busy}
          onClick={() => onMove({ kind: "noRoom" })}
          type="button"
          variant="outline"
        >
          No room
        </Button>
      ) : null}
      <Button onClick={onStop} type="button" variant="outline">
        Never mind
      </Button>
    </div>
  );
}

/** The CRM fills a trip as a whole, whatever group is open, so the words name the whole trip. */
interface WholeTrip {
  isInGroups: boolean;
  waiting: number;
}
function wholeTripOf({ groups }: Rooms): WholeTrip {
  const open = groups.filter(({ hasHotel }) => hasHotel);
  return {
    isInGroups: groups.length > 1,
    waiting: open.reduce((sum, { waiting }) => sum + waiting.length, 0),
  };
}

/**
 * Fills the rooms. A change of many people cannot be taken back in one press, so the server says how
 * many it moves and moves nobody until somebody agreed.
 */
function useFillRooms(jobCardId: Id<"jobCards">) {
  const fillNow = useMutation(api.crm.rooms.fillNow);
  const { confirm } = usePortalConfirm();
  const ask = useAskMany();
  /** `letGo`: whom staff took out of the rooms, and this press leaves to the CRM again. */
  return async ({ isInGroups, waiting }: WholeTrip, letGo: string[] = []) => {
    const some = plural(waiting, "person", "people");
    const wanted = await ask(waiting, {
      confirmLabel: "Fill the rooms",
      message: `${some}${isInGroups ? " in all groups of this trip" : ""} have no room. The CRM gives them one where it can: families first, then men with men and women with women.`,
      title: isInGroups
        ? `Fill the rooms of the whole trip, ${some}?`
        : `Fill the rooms for ${some}?`,
    });
    if (!wanted) {
      return null;
    }
    let answer = await fillNow({ jobCardId, letGo });
    // Nothing is changed before the yes. When more people would move by then, it is asked again.
    while (answer.movesWithoutUndo !== null) {
      const people = plural(answer.movesWithoutUndo, "person", "people");
      // biome-ignore lint/performance/noAwaitInLoops: One question after the other.
      const agreed = await confirm({
        confirmLabel: `Move ${people}`,
        message: `This moves ${people} and cannot be undone in one press.`,
        title: "Fill the rooms now?",
      });
      if (!agreed) {
        return null;
      }
      answer = await fillNow({ agreedTo: answer.movesWithoutUndo, jobCardId, letGo });
    }
    return answer;
  };
}

/** The CRM has not looked at these people yet, or somebody has to start it: nobody is given a room before. */
const NOT_TRIED = new Set<Waiting["reason"]>(["being_placed", "no_hotel", "waits_for_button"]);

/**
 * A room each for everybody who waits, and the way back for all of them together. A large group goes in
 * parts; the server keeps them as one change, also when this page is closed on the way.
 */
function useRoomEach({
  group,
  jobCardId,
  save,
}: {
  group: RoomGroup;
  jobCardId: Id<"jobCards">;
  save: ReturnType<typeof useSave>;
}) {
  const { finish, thing } = useOperations();
  const giveRoomEach = useMutation(api.crm.rooms.giveRoomEach);
  const takeBack = useMutation(api.crm.rooms.takeBackRoomEach);
  const { confirm } = usePortalConfirm();
  return async () => {
    const travellerIds = group.waiting.map(({ id }) => id);
    const total = travellerIds.length;
    const people = plural(total, "person", "people");
    const agreed = await confirm({
      confirmLabel: total === 1 ? "Give the room" : `Give ${total} rooms`,
      message: `${people} without a room ${total === 1 ? "gets" : "get"} ${plural(total, "new room", "new rooms")}, one person in each. You can take ${total === 1 ? "it" : "them all"} back in one press.`,
      title: `Give ${people} a room each?`,
    });
    if (!agreed) {
      return;
    }
    let runId: Id<"roomFillRuns"> | undefined;
    let done = 0;
    const isSaved = await save.run(async (onStep) => {
      for (let more = true; more; ) {
        try {
          // biome-ignore lint/performance/noAwaitInLoops: each part goes on where the last one ended.
          const answer = await giveRoomEach({
            jobCardId,
            runId,
            travelBatchId: group.travelBatchId,
            travellerIds,
          });
          ({ more } = answer);
          done += answer.people;
          runId = answer.runId ?? undefined;
        } catch (error) {
          throw done > 0 ? new StoppedHalfWay(done, total, error) : error;
        }
        onStep(done, total);
      }
    });
    if (isSaved) {
      const given = runId;
      finish({
        message:
          done === 0
            ? "They all have a room by now."
            : `${plural(done, "person has", "people have")} a room of their own.`,
        next: thing?.key,
        undo: given && done > 0 ? () => takeBack({ runId: given }) : undefined,
      });
    }
  };
}

/** The way back, for as long as somebody still has the room of that press. */
function RoomEachGiven({ given }: { given: NonNullable<RoomGroup["roomEach"]> }) {
  const { reader } = useOperations();
  const takeBack = useMutation(api.crm.rooms.takeBackRoomEach);
  const { confirm } = usePortalConfirm();
  const save = useSave("The rooms");
  const people = plural(given.people, "person", "people");
  const press = async () => {
    const agreed = await confirm({
      confirmLabel: "Take the rooms back",
      message: `${people} will be without a room again. Anybody moved since then keeps their room.`,
      title: `Take the rooms of ${people} back?`,
    });
    if (agreed) {
      await save.run(() => takeBack({ runId: given.id }));
    }
  };
  return (
    <div className="ops-notice" data-quiet="true">
      <span>
        {given.byName} gave {people} a room each.
      </span>
      {reader.canEdit ? (
        <Button className="ops-link" disabled={save.busy} onClick={press} type="button">
          Take {plural(given.people, "room", "rooms")} back
        </Button>
      ) : null}
      <Problem>{save.problem}</Problem>
    </div>
  );
}

function WithoutRoom({
  automatic,
  group,
  jobCardId,
  save,
  wholeTrip,
}: {
  automatic: boolean;
  group: RoomGroup;
  jobCardId: Id<"jobCards">;
  save: ReturnType<typeof useSave>;
  wholeTrip: WholeTrip;
}) {
  const { hasHotel, waiting } = group;
  const giveRoomEach = useRoomEach({ group, jobCardId, save });
  const moveToRoom = useMutation(api.crm.rooms.moveToRoom);
  const fillRooms = useFillRooms(jobCardId);
  const [one, other] = waiting;
  const together = () =>
    save.run(async () => {
      if (!(one && other)) {
        return;
      }
      const { room } = await moveToRoom({
        seenRoom: "",
        to: { kind: "newRoom" },
        travellerId: one.id,
      });
      if (room) {
        await moveToRoom({
          seenRoom: "",
          to: { kind: "room", room, seenPeople: [one.id] },
          travellerId: other.id,
        });
      }
    });
  const leftOut = waiting.filter(({ reason }) => reason === "left_out_by_staff");
  const fillAgain = () =>
    save.run(() =>
      fillRooms(
        wholeTrip,
        leftOut.map(({ id }) => id)
      )
    );
  // Without a hotel there are no rooms to give, and before the CRM tried, it would find most of them one.
  const mayGive = hasHotel && !waiting.some(({ reason }) => NOT_TRIED.has(reason));
  return (
    <div className="ops-do empty:hidden">
      {automatic && leftOut.length > 0 ? (
        <Button disabled={save.busy} onClick={fillAgain} type="button" variant="outline">
          {wholeTrip.isInGroups ? "Fill the rooms of the whole trip again" : "Fill the rooms again"}
        </Button>
      ) : null}
      {mayGive ? (
        <Button disabled={save.busy} onClick={giveRoomEach} type="button" variant="primary">
          Give {plural(waiting.length, "person a room", "people a room each")}
        </Button>
      ) : null}
      {mayGive && waiting.length === 2 ? (
        <Button disabled={save.busy} onClick={together} type="button" variant="outline">
          Put them together
        </Button>
      ) : null}
      <Progress save={save} />
    </div>
  );
}

/** The rooms and the people without one that the search leaves, in the order somebody needs them. */
function useRoomsOnShow(group: RoomGroup, moving: Moving | null) {
  const [search, setSearch] = useState("");
  const words = search.trim().toLowerCase();
  const fits = (...texts: string[]) => texts.some((text) => text.toLowerCase().includes(words));
  const waiting = group.waiting.filter(({ fullName }) => fits(fullName));
  // The rooms somebody has to look at come first; for somebody who moves, those with a free bed.
  const isLast = (room: Room) => (moving ? isFull(room, moving) : !room.toLookAt);
  const inOrder = group.rooms
    .filter(({ people, room }) => fits(room, ...people.map(({ fullName }) => fullName)))
    .sort((left, right) => Number(isLast(left)) - Number(isLast(right)));
  const { more, part } = useShownPart(
    moving ? inOrder.filter(({ room }) => room !== moving.room) : inOrder
  );
  const field = (
    <>
      {group.rooms.length + group.waiting.length > SEARCHED_FROM ? (
        <PortalSearchField
          label="Find a person or a room"
          onChange={(event: ChangeEvent<HTMLInputElement>) => setSearch(event.target.value)}
          placeholder="Find a person or a room"
          value={search}
          wrapperClassName="mt-4 w-full sm:w-60"
        />
      ) : null}
      {words && inOrder.length + (moving ? 0 : waiting.length) === 0 ? (
        <p className="ops-why">No room and nobody by that name.</p>
      ) : null}
    </>
  );
  return { field, more, part, waiting };
}

function GroupRooms({
  automatic,
  fillOffered,
  group,
  trip,
  wholeTrip,
}: Pick<TripPanelProps, "trip"> & {
  automatic: boolean;
  fillOffered: boolean;
  group: RoomGroup;
  wholeTrip: WholeTrip;
}) {
  const { finish, reader, thing } = useOperations();
  const moveToRoom = useMutation(api.crm.rooms.moveToRoom);
  const undoMove = useMutation(api.crm.rooms.undoMove);
  const confirmRoom = useMutation(api.crm.rooms.confirmRoom);
  const setRoomKind = useMutation(api.crm.rooms.setRoomKind);
  const undoRoomKind = useMutation(api.crm.rooms.undoRoomKind);
  const save = useSave(`The rooms of ${tripName(trip)}`);
  const toast = usePortalToast();
  const [moving, setMoving] = useState<Moving | null>(null);
  const { field, more, part, waiting } = useRoomsOnShow(group, moving);
  const move = async (person: Moving, to: RoomChoice) => {
    let undo: (() => Promise<object | null>) | undefined;
    let message = "";
    const isSaved = await save.run(async () => {
      const answer = await moveToRoom({ seenRoom: person.room, to, travellerId: person.id });
      message = answer.room
        ? `${person.name} is in ${answer.room}.`
        : `${person.name} has no room now.`;
      undo = async () => {
        const undone = await undoMove({
          before: answer.before,
          press: answer.press,
          seenRoom: answer.room ?? "",
          travellerId: person.id,
        });
        if (undone.note) {
          toast.success(undone.note);
        }
        return undone;
      };
    });
    if (isSaved) {
      setMoving(null);
      // The rooms stay open, so several people can be moved.
      finish({ message, next: thing?.key, undo });
    }
  };
  const confirm = (room: Room) =>
    save.run(() =>
      confirmRoom({
        jobCardId: trip.jobCardId,
        room: room.room,
        seenPeople: seenIn(room),
        travelBatchId: group.travelBatchId,
      })
    );
  const changeKind = async (room: Room, chosen: string) => {
    const kind = ROOM_KINDS.find((one) => one === chosen);
    if (!kind) {
      return;
    }
    const place = {
      jobCardId: trip.jobCardId,
      room: room.room,
      travelBatchId: group.travelBatchId,
    };
    let undo: (() => Promise<object>) | undefined;
    const isSaved = await save.run(async () => {
      const { before, press } = await setRoomKind({ ...place, kind, seenPeople: seenIn(room) });
      undo = async () => {
        const undone = await undoRoomKind({ ...place, before, press, seenKind: kind });
        if (undone.note) {
          toast.success(undone.note);
        }
        return undone;
      };
    });
    if (isSaved) {
      finish({ message: `${room.room} is a ${kind.toLowerCase()} now.`, next: thing?.key, undo });
    }
  };
  const rooms = (
    <>
      {field}
      <SavingFields saving={save.busy}>
        <ul className="ops-rooms">
          {moving || !reader.canEdit
            ? null
            : waiting.map(({ fullName, id, isMinor, reason }) => (
                <li className="ops-room" data-waiting="true" key={id}>
                  <Button
                    className="ops-name"
                    onClick={() => setMoving({ id, isMinor, name: personName(fullName), room: "" })}
                    type="button"
                  >
                    {personName(fullName)}
                  </Button>
                  <b>No room yet</b>
                  <span className="ops-small">
                    {WHY_WAITING[reason] === "No room yet" ? "" : WHY_WAITING[reason]}
                  </span>
                </li>
              ))}
          {part.map((room) => (
            <RoomCard
              key={room.room}
              moving={moving}
              onConfirm={() => confirm(room)}
              onKind={(kind) => changeKind(room, kind)}
              onMove={setMoving}
              onPut={() =>
                moving && move(moving, { kind: "room", room: room.room, seenPeople: seenIn(room) })
              }
              room={room}
            />
          ))}
        </ul>
      </SavingFields>
      {more}
    </>
  );
  if (moving) {
    return (
      <PanelBody
        title={`Where does ${moving.name} sleep?`}
        why="Press a room, or give them their own."
      >
        <Problem>{save.problem}</Problem>
        <MoveChoices
          busy={save.busy}
          moving={moving}
          onMove={(to) => move(moving, to)}
          onStop={() => setMoving(null)}
        />
        {rooms}
      </PanelBody>
    );
  }
  const step = tripSteps(trip, reader).find(({ kind }) => kind === "rooms");
  const count = roomCountWords(group.rooms, group.extraBeds);
  return (
    <PanelBody
      title={step?.text ?? "Rooms"}
      why={[count && `${count}.`, reader.canEdit && "Press a name to move somebody."]
        .filter(Boolean)
        .join(" ")}
    >
      <Problem>{save.problem}</Problem>
      {reader.canEdit && !fillOffered && group.waiting.length > 0 ? (
        <WithoutRoom
          automatic={automatic}
          group={group}
          jobCardId={trip.jobCardId}
          save={save}
          wholeTrip={wholeTrip}
        />
      ) : null}
      {rooms}
      {reader.seesHotels ? <HotelLines trip={trip} /> : null}
    </PanelBody>
  );
}

/** The last automatic change, to take back in one press. */
function LastRun({ rooms }: { rooms: Rooms }) {
  const undoRun = useMutation(api.crm.rooms.undoRun);
  const { confirm } = usePortalConfirm();
  const save = useSave("The rooms");
  // The first filling has a line of its own.
  const last = rooms.runs.find(({ id }) => id !== rooms.firstFilling?.id);
  const [stayed, setStayed] = useState<readonly string[]>([]);
  if (stayed.length > 0) {
    return (
      <p className="ops-notice" role="status">
        {stayed.map(personName).join(", ")} {stayed.length === 1 ? "stays" : "stay"} where they are:
        somebody else is in their old room by now.
      </p>
    );
  }
  if (!last || last.undoneByName) {
    return null;
  }
  const people = plural(last.people, "person", "people");
  const takeBack = async () => {
    // One press here moves a whole group, unlike the Undo of one move, so it is asked first.
    const agreed = await confirm({
      confirmLabel: "Take the rooms back",
      message: `${people} go back to the rooms they had before, or to none. Anybody moved since then keeps their room.`,
      title: `Take the rooms of ${people} back?`,
    });
    if (agreed) {
      await save.run(async () => {
        const answer = await undoRun({ runId: last.id });
        setStayed(answer.stayed);
      });
    }
  };
  return (
    <div className="ops-notice" data-quiet="true">
      <span>{plural(last.people, "person was", "people were")} given a room automatically.</span>
      {last.canUndo ? (
        <Button className="ops-link" disabled={save.busy} onClick={takeBack} type="button">
          Take them back
        </Button>
      ) : null}
      <Problem>{save.problem}</Problem>
    </div>
  );
}

function firstFillWords({ isHalfUndone, people }: NonNullable<Rooms["firstFilling"]>) {
  if (isHalfUndone) {
    return `Not all rooms are taken back yet. ${plural(people, "person has", "people have")} one still.`;
  }
  return people > 0
    ? `The CRM gave ${plural(people, "person their room", "people their rooms")}.`
    : "The CRM fills the rooms of this trip. Nobody has got one yet.";
}

/** The way back of the first filling: also after later changes, and when nothing fills itself now. */
function FirstFillGiven({ first }: { first: NonNullable<Rooms["firstFilling"]> }) {
  const undoRun = useMutation(api.crm.rooms.undoRun);
  const { confirm } = usePortalConfirm();
  const save = useSave("The rooms");
  const takeBack = async () => {
    const people = plural(first.people, "person", "people");
    const agreed = await confirm({
      confirmLabel: "Take the rooms back",
      message: `${people} will be without a room again, and the CRM gives out no rooms until somebody presses "Fill the rooms". Anybody given a room by hand keeps it.`,
      title: first.people > 0 ? `Take the rooms of ${people} back?` : "Take all rooms back?",
    });
    if (agreed) {
      await save.run(() => undoRun({ runId: first.id }));
    }
  };
  return (
    <div className="ops-notice" data-quiet="true">
      <span>{firstFillWords(first)}</span>
      <Button className="ops-link" disabled={save.busy} onClick={takeBack} type="button">
        {first.isHalfUndone ? "Take the rest back" : "Take all rooms back"}
      </Button>
      <Problem>{save.problem}</Problem>
    </div>
  );
}

const fillWords = ({ isInGroups }: WholeTrip) =>
  isInGroups ? "Fill the rooms of the whole trip" : "Fill the rooms";

/** Nobody is moved by surprise: a trip that had people already waits for this press. */
function FirstFill({ jobCardId, wholeTrip }: { jobCardId: Id<"jobCards">; wholeTrip: WholeTrip }) {
  const { finish, thing } = useOperations();
  const fillRooms = useFillRooms(jobCardId);
  const save = useSave("The rooms");
  const fill = async () => {
    let message = "";
    const isSaved = await save.run(async () => {
      const answer = await fillRooms(wholeTrip);
      if (!answer) {
        return;
      }
      const people = plural(answer.changed, "person has", "people have");
      message = answer.more
        ? `${people} a room. The others get theirs now.`
        : `${people} a room. You can take them all back.`;
    });
    if (isSaved && message) {
      finish({ message, next: thing?.key });
    }
  };
  return (
    <section className="ops-notice">
      <span>
        This trip had people before the rooms filled themselves, so nobody was put in a room yet.
        Families go first, then men with men and women with women. You can take it all back.
        <Problem>{save.problem}</Problem>
      </span>
      <Button disabled={save.busy} onClick={fill} type="button" variant="primary">
        {save.busy ? "Filling…" : fillWords(wholeTrip)}
      </Button>
    </section>
  );
}

export function RoomsPanel({ trip }: TripPanelProps) {
  const { reader } = useOperations();
  const rooms = useQuery(api.crm.rooms.getTripRooms, { jobCardId: trip.jobCardId });
  if (!rooms) {
    return (
      <PanelMessage busy={rooms === undefined}>
        {rooms === undefined ? "Opening the rooms…" : "You may not see these rooms."}
      </PanelMessage>
    );
  }
  const group = rooms.groups.find(({ travelBatchId }) => travelBatchId === trip.travelBatchId);
  return (
    <div className="ops-panel-scroll">
      {reader.canEdit && rooms.firstFilling ? <FirstFillGiven first={rooms.firstFilling} /> : null}
      <LastRun rooms={rooms} />
      {rooms.automatic ? null : (
        <p className="ops-notice">
          Rooms do not fill themselves now: an Admin switched that off. You can still give people a
          room here.
        </p>
      )}
      {rooms.fillOffered ? (
        <FirstFill jobCardId={trip.jobCardId} wholeTrip={wholeTripOf(rooms)} />
      ) : null}
      {rooms.notice ? <p className="ops-notice">{rooms.notice}</p> : null}
      {group?.roomEach ? <RoomEachGiven given={group.roomEach} key={group.roomEach.id} /> : null}
      <ConfirmKinds groups={rooms.groups} jobCardId={trip.jobCardId} />
      {group ? (
        <GroupRooms
          automatic={rooms.automatic}
          fillOffered={rooms.fillOffered}
          group={group}
          trip={trip}
          wholeTrip={wholeTripOf(rooms)}
        />
      ) : (
        <PanelBody
          title="Rooms fill themselves"
          why="When the last passport is in: families first, then men with men and women with women. You can change them after that."
        >
          {reader.seesHotels ? <HotelLines trip={trip} /> : null}
        </PanelBody>
      )}
    </div>
  );
}
