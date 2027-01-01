import type { RoomTypeLabel } from "../../lib/roomTypes";

/**
 * Who shares a room with whom, for the people of one departing group. Families first, then men with
 * men and women with women, by the kind of room each person has. A child is with their own parent or
 * guardian or waits for a person. What a person set by hand is never moved, and rooms that are
 * right already stay as they are. The same people always give the same rooms.
 */

/** Beds per kind of room (agreed for the first release, 31 Dec 2026). */
export const ROOM_BEDS = {
  "Child with Bed": 0,
  Double: 2,
  "Family Room": 4,
  Single: 1,
  Triple: 3,
  Twin: 2,
} as const satisfies Record<RoomTypeLabel, number>;
/** One child may sleep on an extra bed in these, in the room of their own parent or guardian. */
const TAKES_EXTRA_BED = new Set<RoomTypeLabel>(["Double", "Twin"]);

export const ROOM_WAITING_REASONS = [
  "age_not_recorded",
  "child_has_single_room",
  "child_without_guardian",
  "companion_to_check",
  "family_too_big_for_room",
  "gender_not_recorded",
  "guardian_in_single_room",
  "guardian_not_in_group",
  "guardian_set_by_staff",
  "left_out_by_staff",
  "nobody_to_share_with",
  "room_type_for_child",
] as const;
export type RoomWaitingReason = (typeof ROOM_WAITING_REASONS)[number];

export interface RoomPerson {
  /** People this person travels with, by name. It says nothing about sharing a room. */
  companionIds: readonly string[];
  gender: "men" | "women" | null;
  guardianIds: readonly string[];
  id: string;
  isMinor: boolean | undefined;
  roomType: RoomTypeLabel;
  /** People recorded as sharing the room of this person. */
  sharesWithIds: readonly string[];
}

/** Where somebody is now. A person without a room who was left out by hand has `room` null. */
export interface RoomPlace {
  by: "automatic" | "staff";
  kind: RoomTypeLabel;
  room: string | null;
}

export interface PlannedRoom {
  kind: RoomTypeLabel;
  memberIds: string[];
  /** The room this one was, or null for a new one that still needs a name. */
  room: string | null;
}

export interface RoomPlan {
  rooms: PlannedRoom[];
  waiting: Map<string, RoomWaitingReason>;
}

type People = ReadonlyMap<string, RoomPerson>;

function withOwnGuardian(child: RoomPerson, memberIds: readonly string[]) {
  const members = new Set(memberIds);
  return child.guardianIds.some((id) => members.has(id));
}

/** Whether these people fit a kind of room, counting the extra bed of a child with their guardian. */
export function fitsRoom(kind: RoomTypeLabel, members: readonly RoomPerson[]) {
  const beds = ROOM_BEDS[kind];
  if (members.length <= beds) {
    return true;
  }
  const ids = members.map(({ id }) => id);
  return (
    TAKES_EXTRA_BED.has(kind) &&
    members.length === beds + 1 &&
    members.some((member) => member.isMinor === true && withOwnGuardian(member, ids))
  );
}

/** Twin and Double hold the same number of people, so a couple with one of each still shares. */
const sameSize = (left: RoomTypeLabel, right: RoomTypeLabel) =>
  left === right || (TAKES_EXTRA_BED.has(left) && TAKES_EXTRA_BED.has(right));

function membersOf(ids: readonly string[], people: People) {
  return ids.flatMap((id) => people.get(id) ?? []);
}

/** Everybody somebody names as their guardian. A guardian is an adult, also without a recorded age. */
function guardiansNamed(people: People) {
  return new Set([...people.values()].flatMap(({ guardianIds }) => guardianIds));
}

const isKnownChild = (person: RoomPerson) => person.isMinor === true;

const names = (list: "companionIds" | "sharesWithIds", left: RoomPerson, right: RoomPerson) =>
  left[list].includes(right.id) || right[list].includes(left.id);

/** Whom each person is recorded with in any way: only they can be tied, so only they are compared. */
type Links = ReadonlyMap<string, ReadonlySet<string>>;

function linksOf(people: People): Links {
  const links = new Map<string, Set<string>>();
  const link = (left: string, right: string) => {
    if (left !== right && people.has(left) && people.has(right)) {
      links.set(left, (links.get(left) ?? new Set()).add(right));
      links.set(right, (links.get(right) ?? new Set()).add(left));
    }
  };
  for (const { companionIds, guardianIds, id, sharesWithIds } of people.values()) {
    for (const other of [...companionIds, ...guardianIds, ...sharesWithIds]) {
      link(id, other);
    }
    // Two guardians of one child are a couple.
    for (const guardian of guardianIds) {
      for (const other of guardianIds) {
        link(guardian, other);
      }
    }
  }
  return links;
}

/** What is recorded about who belongs to whom in a group. */
interface Ties {
  /**
   * How surely two grown-ups are a couple, 1 the surest: the rooming list says they share, they are
   * guardians of one child, or they travel together, a man and a woman who both have a Double. Null
   * when nothing says so. Somebody with a Single chose to be alone.
   */
  coupleRank: (left: RoomPerson, right: RoomPerson) => 1 | 2 | 3 | null;
  /** Whether anybody in the group, placed already or not, may be the other half of a couple. */
  hasPartner: (person: RoomPerson) => boolean;
  isGrownUp: (person: RoomPerson) => boolean;
  /** Two grown-ups of whom something recorded says that they can share. */
  isTied: (left: RoomPerson, right: RoomPerson) => boolean;
  links: Links;
  /** Tied, or two men or two women who are both known to be grown up. */
  mayShare: (left: RoomPerson, right: RoomPerson) => boolean;
}

function tiesOf(people: People): Ties {
  const guardians = guardiansNamed(people);
  const sharedChild = new Set(
    [...people.values()].flatMap(({ guardianIds }) =>
      guardianIds.flatMap((left) => guardianIds.map((right) => `${left}|${right}`))
    )
  );
  const isGrownUp = (person: RoomPerson) => person.isMinor === false || guardians.has(person.id);
  const isSameGender = (left: RoomPerson, right: RoomPerson) =>
    left.gender !== null && left.gender === right.gender;
  /** Not recorded is not the other one: a man and a woman are only who is known to be. */
  const isManAndWoman = (left: RoomPerson, right: RoomPerson) =>
    left.gender !== null && right.gender !== null && left.gender !== right.gender;
  const coupleRank: Ties["coupleRank"] = (left, right) => {
    if (
      [left, right].some((person) => isKnownChild(person) || person.roomType === "Single") ||
      left.id === right.id
    ) {
      return null;
    }
    if (names("sharesWithIds", left, right)) {
      return 1;
    }
    if (sharedChild.has(`${left.id}|${right.id}`)) {
      return 2;
    }
    return names("companionIds", left, right) &&
      isManAndWoman(left, right) &&
      left.roomType === "Double" &&
      right.roomType === "Double"
      ? 3
      : null;
  };
  const links = linksOf(people);
  const partnered = new Set(
    [...people.values()]
      .filter((left) =>
        membersOf([...(links.get(left.id) ?? [])], people).some(
          (right) => coupleRank(left, right) !== null
        )
      )
      .map(({ id }) => id)
  );
  const isTied: Ties["isTied"] = (left, right) =>
    coupleRank(left, right) !== null ||
    (names("companionIds", left, right) &&
      isSameGender(left, right) &&
      !(isKnownChild(left) || isKnownChild(right)));
  return {
    coupleRank,
    hasPartner: ({ id }) => partnered.has(id),
    isGrownUp,
    isTied,
    links,
    mayShare: (left, right) =>
      isTied(left, right) || (isSameGender(left, right) && isGrownUp(left) && isGrownUp(right)),
  };
}

const everyPair = (
  members: readonly RoomPerson[],
  holds: (left: RoomPerson, right: RoomPerson) => boolean
) => members.every((left, index) => members.slice(index + 1).every((right) => holds(left, right)));

/**
 * Lists of people who are joined, directly or through others, in the order of `people`. Only linked
 * people can be joined, so a large group is not compared everybody with everybody.
 */
function joinedGroups(
  people: readonly RoomPerson[],
  links: Links,
  isJoined: (left: RoomPerson, right: RoomPerson) => boolean
) {
  const open = new Map(people.map((person) => [person.id, person]));
  const order = new Map(people.map(({ id }, index) => [id, index]));
  const at = ({ id }: RoomPerson) => order.get(id) ?? 0;
  const groups: RoomPerson[][] = [];
  for (const first of people) {
    if (!open.delete(first.id)) {
      continue;
    }
    const group = [first];
    // The list grows while it is walked: whoever joins brings the people joined to them.
    for (const member of group) {
      for (const id of links.get(member.id) ?? []) {
        const other = open.get(id);
        if (other && isJoined(member, other)) {
          open.delete(id);
          group.push(other);
        }
      }
    }
    groups.push(group.sort((left, right) => at(left) - at(right)));
  }
  return groups;
}

/**
 * The couples, or three or four people who share, among these grown-ups: the surest first. People
 * who are tied in a way that does not make one clear room, such as one man recorded with two women,
 * are in none, and staff decide.
 */
function couplesAmong(grownUps: readonly RoomPerson[], ties: Ties) {
  const couples: RoomPerson[][] = [];
  const done = new Set<RoomPerson>();
  for (const rank of [1, 2, 3] as const) {
    const open = grownUps.filter((person) => !done.has(person));
    for (const group of joinedGroups(open, ties.links, (a, b) => ties.coupleRank(a, b) === rank)) {
      if (group.length === 1) {
        continue;
      }
      for (const person of group) {
        done.add(person);
      }
      const isOneRoom =
        group.length <= ROOM_BEDS[group[0].roomType] &&
        everyPair(group, (a, b) => sameSize(a.roomType, b.roomType) && ties.mayShare(a, b));
      if (isOneRoom) {
        couples.push(group);
      }
    }
  }
  return couples;
}

/** A guardian of this child, or the other half of a couple with a guardian who is there too. */
function isOfFamily(
  child: RoomPerson,
  grownUp: RoomPerson,
  members: readonly RoomPerson[],
  ties: Ties
) {
  const guardians = new Set(child.guardianIds);
  return (
    guardians.has(grownUp.id) ||
    members.some((member) => guardians.has(member.id) && ties.coupleRank(member, grownUp) !== null)
  );
}

/**
 * The one rule of who may be in a room with whom, asked for every automatic write. A grown-up may
 * share with every other grown-up there and is of the family of every child. A child is with a
 * guardian, and every grown-up there is of its family. What is not recorded speaks against it.
 */
function mayBeWith(person: RoomPerson, members: readonly RoomPerson[], ties: Ties) {
  const others = members.filter(({ id }) => id !== person.id);
  if (isKnownChild(person)) {
    const guardians = new Set(person.guardianIds);
    return (
      others.some(({ id }) => guardians.has(id)) &&
      others.every((other) => isKnownChild(other) || isOfFamily(person, other, members, ties))
    );
  }
  return others.every((other) =>
    isKnownChild(other) ? isOfFamily(other, person, members, ties) : ties.mayShare(person, other)
  );
}

interface FamilyRooms {
  /** Children without a place in the room of a guardian. */
  childrenLeft: RoomPerson[];
  /** Grown-ups the family has no room to fill with. */
  grownUpsLeft: RoomPerson[];
  rooms: { kind: RoomTypeLabel; members: RoomPerson[] }[];
}

type FamilyRoom = FamilyRooms["rooms"][number];

/** A child is with a guardian of their own, and with nobody but guardians and whom those share with. */
function childFits(child: RoomPerson, { kind, members }: FamilyRoom, ties: Ties) {
  return (
    kind !== "Single" &&
    mayBeWith(child, [...members, child], ties) &&
    fitsRoom(kind, [...members, child])
  );
}

/** Somebody joins people they are tied to, and never a child or a couple that is not theirs. */
function friendFits(person: RoomPerson, { kind, members }: FamilyRoom, ties: Ties) {
  const hasCouple = !everyPair(members, (a, b) => ties.coupleRank(a, b) === null);
  return (
    kind !== "Single" &&
    sameSize(kind, person.roomType) &&
    members.length < ROOM_BEDS[kind] &&
    !members.some(isKnownChild) &&
    members.every((member) => ties.mayShare(member, person)) &&
    (hasCouple
      ? members.every((member) => ties.isTied(member, person))
      : members.some((member) => ties.isTied(member, person)))
  );
}

/** Seats a family: these units first, then each child with a guardian, then friends. */
function seatFamily(
  grownUps: readonly RoomPerson[],
  children: readonly RoomPerson[],
  { couples, isApart, ties }: { couples: readonly RoomPerson[][]; isApart: boolean; ties: Ties }
): FamilyRooms {
  const inCouple = new Set(couples.flat());
  const units = isApart ? grownUps.map((person) => [person]) : couples;
  const rooms: FamilyRoom[] = units.map((unit) => ({ kind: unit[0].roomType, members: [...unit] }));
  const others = isApart ? [] : grownUps.filter((person) => !inCouple.has(person));
  const guardians = new Set(children.flatMap(({ guardianIds }) => guardianIds));
  for (const person of others.filter(({ id }) => guardians.has(id))) {
    rooms.push({ kind: person.roomType, members: [person] });
  }
  const childrenLeft = children.filter((child) => {
    if (child.roomType === "Single") {
      return true;
    }
    const [room] = rooms
      .filter((candidate) => childFits(child, candidate, ties))
      .sort((left, right) => left.members.length - right.members.length);
    room?.members.push(child);
    return !room;
  });
  const alone = rooms
    .filter(({ members }) => members.length === 1)
    .flatMap(({ members }) => members);
  const seated = rooms.filter(({ members }) => members.length > 1);
  const inRoom = new Set(seated.flatMap(({ members }) => members));
  const grownUpsLeft: RoomPerson[] = isApart ? alone : [];
  for (const person of others.filter((candidate) => !inRoom.has(candidate))) {
    // Somebody who may be one of a couple joins nobody else: staff say whose room it is.
    const room = ties.hasPartner(person)
      ? undefined
      : seated.find((candidate) => friendFits(person, candidate, ties));
    if (room) {
      room.members.push(person);
    } else if (ties.hasPartner(person)) {
      grownUpsLeft.push(person);
    } else {
      seated.push({ kind: person.roomType, members: [person] });
    }
  }
  return {
    childrenLeft,
    grownUpsLeft: [
      ...grownUpsLeft,
      ...seated.filter(({ members }) => members.length === 1).flatMap(({ members }) => members),
    ],
    rooms: seated.filter(({ members }) => members.length > 1),
  };
}

/**
 * The rooms of one family. The parents stay together where every child fits. Where not, each parent
 * takes a child, as long as the family has paid for that many rooms and no parent is left over.
 */
function planFamily(
  family: readonly RoomPerson[],
  couples: readonly RoomPerson[][],
  ties: Ties
): FamilyRooms {
  const children = family.filter(isKnownChild);
  const grownUps = family.filter((person) => !isKnownChild(person));
  const members = new Set(family);
  const own = couples.filter((couple) => couple.every((person) => members.has(person)));
  const together = seatFamily(grownUps, children, { couples: own, isApart: false, ties });
  if (together.childrenLeft.length === 0) {
    return together;
  }
  const apart = seatFamily(grownUps, children, { couples: own, isApart: true, ties });
  const paidBeds = family.filter(({ roomType }) => roomType !== "Child with Bed").length;
  const beds = apart.rooms.reduce((sum, { kind }) => sum + ROOM_BEDS[kind], 0);
  const inCouple = new Set(own.flat());
  return apart.childrenLeft.length < together.childrenLeft.length &&
    beds <= paidBeds &&
    !apart.grownUpsLeft.some((person) => inCouple.has(person))
    ? apart
    : together;
}

function whyChildWaits(
  child: RoomPerson,
  { people, settled }: { people: People; settled: ReadonlySet<string> }
): RoomWaitingReason {
  if (child.roomType === "Single") {
    return "child_has_single_room";
  }
  if (child.guardianIds.length === 0) {
    return "child_without_guardian";
  }
  const here = membersOf(child.guardianIds, people);
  if (here.length === 0) {
    return "guardian_not_in_group";
  }
  const free = here.filter(({ id }) => !settled.has(id));
  if (free.length === 0) {
    return "guardian_set_by_staff";
  }
  return free.every(({ roomType }) => roomType === "Single")
    ? "guardian_in_single_room"
    : "family_too_big_for_room";
}

/** Why somebody cannot share with a stranger, or null when they can. */
function whyNotWithStrangers(person: RoomPerson, isGuardian: boolean): RoomWaitingReason | null {
  if (person.roomType === "Child with Bed") {
    return person.isMinor === undefined && !isGuardian ? "age_not_recorded" : "room_type_for_child";
  }
  if (person.isMinor === undefined && !isGuardian) {
    return "age_not_recorded";
  }
  return person.gender ? null : "gender_not_recorded";
}

interface OpenRoom {
  kind: RoomTypeLabel;
  memberIds: string[];
  room: string;
}

/** The rooms as they are, split into those a person had a hand in and those that are automatic. */
function roomsAsTheyAre(people: People, places: ReadonlyMap<string, RoomPlace>) {
  const rooms = new Map<string, OpenRoom & { byStaff: Set<string> }>();
  for (const { id } of people.values()) {
    const place = places.get(id);
    if (place?.room) {
      const room = rooms.get(place.room) ?? {
        byStaff: new Set<string>(),
        kind: place.kind,
        memberIds: [],
        room: place.room,
      };
      room.memberIds.push(id);
      if (place.by === "staff") {
        room.byStaff.add(id);
      }
      rooms.set(place.room, room);
    }
  }
  const all = [...rooms.values()];
  return {
    automatic: all.filter(({ byStaff }) => byStaff.size === 0),
    touched: all.filter(({ byStaff }) => byStaff.size > 0),
  };
}

/**
 * Who stays in a room a person had a hand in, or that is about to be saved. Whoever staff put there
 * stays. Of the others, those stay who may be with everybody there and whom the room holds: the
 * grown-ups first, so that a child finds its guardian.
 */
function whoStays(
  { byStaff, kind, memberIds }: OpenRoom & { byStaff: ReadonlySet<string> },
  people: People,
  ties: Ties
) {
  const members = membersOf(memberIds, people);
  const kept = members.filter(({ id }) => byStaff.has(id));
  const open = members.filter(({ id }) => !byStaff.has(id));
  for (const person of [
    ...open.filter((one) => !isKnownChild(one)),
    ...open.filter(isKnownChild),
  ]) {
    const together = [...kept, person];
    if (mayBeWith(person, together, ties) && fitsRoom(kind, together)) {
      kept.push(person);
    }
  }
  const ids = new Set(kept.map(({ id }) => id));
  return memberIds.filter((id) => ids.has(id));
}

/** What the rules say about the rooms of a group before they are saved, whoever filled them. */
export function roomRulesOf(everybody: readonly RoomPerson[]) {
  const people: People = new Map(everybody.map((person) => [person.id, person]));
  const ties = tiesOf(people);
  const isRecordedTogether = (left: RoomPerson, right: RoomPerson) =>
    ties.isTied(left, right) || names("companionIds", left, right);
  return {
    /** Whether this person may be with everybody else named. */
    mayBeWith: (id: string, memberIds: readonly string[]) => {
      const person = people.get(id);
      return Boolean(person && mayBeWith(person, membersOf(memberIds, people), ties));
    },
    /**
     * People who, as far as anybody recorded, do not belong in one room: a man and a woman nothing
     * joins, or a child with a grown-up who is not family. Staff may know better, so it is asked.
     */
    needsLook: (memberIds: readonly string[]) => {
      const members = membersOf(memberIds, people);
      return !everyPair(members, (left, right) => {
        const [child, other] = isKnownChild(left) ? [left, right] : [right, left];
        if (isKnownChild(child)) {
          return (
            other.isMinor !== false ||
            isOfFamily(child, other, members, ties) ||
            names("companionIds", child, other)
          );
        }
        return (
          !(left.gender && right.gender) ||
          left.gender === right.gender ||
          isRecordedTogether(left, right)
        );
      });
    },
    whoStays: (room: { byStaff: ReadonlySet<string>; kind: RoomTypeLabel; memberIds: string[] }) =>
      whoStays({ ...room, room: "" }, people, ties),
  };
}

function sameMembers(left: readonly string[], right: readonly string[]) {
  const others = new Set(right);
  return left.length === right.length && left.every((id) => others.has(id));
}

const isWhole = (couple: readonly RoomPerson[], memberIds: readonly string[]) => {
  const members = new Set(memberIds);
  const inside = couple.filter(({ id }) => members.has(id)).length;
  return inside === 0 || inside === couple.length;
};

interface Bonds {
  couples: readonly RoomPerson[][];
  ties: Ties;
}

/** Whether a family is as well off in its rooms of now as in the rooms it would be given. */
function familyStays(
  planned: FamilyRooms,
  current: readonly OpenRoom[],
  { bonds, family, people }: { bonds: Bonds; family: ReadonlySet<string>; people: People }
) {
  const { couples, ties } = bonds;
  const own = current.filter(({ memberIds }) => memberIds.some((id) => family.has(id)));
  const placed = own.flatMap(({ memberIds }) => memberIds);
  const wanted = planned.rooms.flatMap(({ members }) => members.map(({ id }) => id));
  const isApart = planned.rooms.some(({ members }) =>
    couples.some(
      (couple) =>
        !isWhole(
          couple,
          members.map(({ id }) => id)
        )
    )
  );
  return (
    own.length === planned.rooms.length &&
    sameMembers(placed, wanted) &&
    own.every(({ kind, memberIds }) => {
      const members = membersOf(memberIds, people);
      const grownUps = members.filter((member) => !isKnownChild(member));
      return (
        members.length > 1 &&
        grownUps.length > 0 &&
        grownUps.every(({ roomType }) => sameSize(roomType, kind)) &&
        everyPair(grownUps, ties.mayShare) &&
        fitsRoom(kind, members) &&
        (isApart ? grownUps.length === 1 : couples.every((couple) => isWhole(couple, memberIds))) &&
        members.every(
          (member) =>
            !isKnownChild(member) ||
            childFits(member, { kind, members: members.filter((other) => other !== member) }, ties)
        )
      );
    })
  );
}

/**
 * Full rooms of friends or a couple who still belong together. They stay, so that one of ten friends
 * who cancels does not move the other nine.
 */
function fullRoomsOf(
  family: readonly RoomPerson[],
  current: readonly OpenRoom[],
  { couples, ties }: Bonds
) {
  const byId = new Map(family.map((person) => [person.id, person]));
  const inCouple = new Set(couples.flat());
  // Somebody who may be one of a couple waits for staff, so no room with others is theirs.
  const isUnclear = (person: RoomPerson) => !inCouple.has(person) && ties.hasPartner(person);
  return current.filter(({ kind, memberIds }) => {
    const members = membersOf(memberIds, byId);
    return (
      members.length === memberIds.length &&
      members.length > 1 &&
      members.length === ROOM_BEDS[kind] &&
      members.every((person) => sameSize(person.roomType, kind) && !isUnclear(person)) &&
      everyPair(members, ties.mayShare) &&
      couples.every((couple) => isWhole(couple, memberIds))
    );
  });
}

/** Gives planned rooms the names of the rooms most of their people are in already. */
function keepNames(
  planned: FamilyRooms["rooms"],
  current: readonly OpenRoom[],
  taken: Set<string>
): PlannedRoom[] {
  return planned.map(({ kind, members }) => {
    const memberIds = members.map(({ id }) => id);
    const own = new Set(memberIds);
    const shared = (room: OpenRoom) => room.memberIds.filter((id) => own.has(id)).length;
    const [best] = current
      .filter((room) => !taken.has(room.room) && shared(room) > 0)
      .sort((left, right) => shared(right) - shared(left));
    if (best) {
      taken.add(best.room);
    }
    return { kind, memberIds, room: best?.room ?? null };
  });
}

interface StrangersPlan {
  /** People no full room is left for. */
  left: string[];
  rooms: PlannedRoom[];
}

/**
 * Men, or women, of one kind of room. Full rooms stay. A room that lost somebody is filled up again,
 * the fullest first; nobody is left in a room that cannot be filled.
 */
function planStrangers(
  strangers: readonly RoomPerson[],
  current: readonly OpenRoom[],
  taken: Set<string>
): StrangersPlan {
  const [first] = strangers;
  if (!first) {
    return { left: [], rooms: [] };
  }
  const kind = first.roomType;
  const beds = ROOM_BEDS[kind];
  const ids = new Set(strangers.map(({ id }) => id));
  const placed = new Set<string>();
  // The emptiest first, so the fullest is taken from the end.
  const own = current
    .filter((room) => room.kind === kind && !taken.has(room.room))
    .map((room) => ({
      memberIds: room.memberIds.filter((id) => ids.has(id)).slice(0, beds),
      // Somebody of the family, or of another kind of room, moves out; the others keep the room.
      room: room.room,
    }))
    .filter(({ memberIds }) => memberIds.length > 0)
    .sort((left, right) => right.memberIds.length - left.memberIds.length)
    .reverse();
  for (const { memberIds } of own) {
    for (const id of memberIds) {
      placed.add(id);
    }
  }
  const free = strangers.map(({ id }) => id).filter((id) => !placed.has(id));
  const rooms: PlannedRoom[] = [];
  for (let room = own.pop(); room; room = own.pop()) {
    while (room.memberIds.length < beds) {
      const next = free.shift() ?? own[0]?.memberIds.pop();
      if (own[0]?.memberIds.length === 0) {
        own.shift();
      }
      if (next === undefined) {
        break;
      }
      room.memberIds.push(next);
    }
    if (room.memberIds.length === beds) {
      taken.add(room.room);
      rooms.push({ kind, memberIds: room.memberIds, room: room.room });
    } else {
      free.push(...room.memberIds);
    }
  }
  while (free.length >= beds) {
    rooms.push({ kind, memberIds: free.splice(0, beds), room: null });
  }
  return { left: free, rooms };
}

/** One plan while it is made. */
interface Planning {
  /** Rooms nobody on the staff had a hand in, as they are now. */
  automatic: readonly OpenRoom[];
  everybody: readonly RoomPerson[];
  people: People;
  rooms: PlannedRoom[];
  /** People whose place a person decided. */
  settled: Set<string>;
  /** Names of rooms that are given out again already. */
  taken: Set<string>;
  ties: Ties;
  waiting: Map<string, RoomWaitingReason>;
}

function startPlan(
  everybody: readonly RoomPerson[],
  places: ReadonlyMap<string, RoomPlace>
): Planning {
  const people: People = new Map(everybody.map((person) => [person.id, person]));
  const ties = tiesOf(people);
  const { automatic, touched } = roomsAsTheyAre(people, places);
  const rooms = touched.map(
    (room): PlannedRoom => ({
      kind: room.kind,
      memberIds: whoStays(room, people, ties),
      room: room.room,
    })
  );
  const leftOut = everybody.filter(({ id }) => {
    const place = places.get(id);
    return place?.by === "staff" && place.room === null;
  });
  return {
    automatic,
    everybody,
    people,
    rooms,
    settled: new Set([
      ...rooms.flatMap(({ memberIds }) => memberIds),
      ...leftOut.map(({ id }) => id),
    ]),
    taken: new Set(),
    ties,
    waiting: new Map(leftOut.map(({ id }) => [id, "left_out_by_staff"])),
  };
}

/** The families among the people whose place is open, each as one list in the order of people. */
function openFamilies({ everybody, settled, ties }: Planning) {
  const open = everybody.filter(({ id }) => !settled.has(id));
  const isGuardian = (left: RoomPerson, right: RoomPerson) => left.guardianIds.includes(right.id);
  return joinedGroups(
    open,
    ties.links,
    (left, right) => ties.isTied(left, right) || isGuardian(left, right) || isGuardian(right, left)
  );
}

function keepRooms({ rooms, taken }: Planning, kept: readonly OpenRoom[]) {
  for (const room of kept) {
    taken.add(room.room);
    rooms.push({ ...room });
  }
}

/** Finds the rooms these people are in, in the order of `rooms`, without a look at the others. */
function roomFinder(rooms: readonly OpenRoom[]) {
  const roomOf = new Map(
    rooms.flatMap((room, at) => room.memberIds.map((id) => [id, { at, room }] as const))
  );
  return (family: readonly RoomPerson[]): OpenRoom[] => {
    const found = new Map(
      family.flatMap(({ id }) => {
        const own = roomOf.get(id);
        return own ? [[own.at, own.room] as const] : [];
      })
    );
    return [...found].sort(([left], [right]) => left - right).map(([, room]) => room);
  };
}

/** Gives every family its rooms. Answers the grown-ups who share with others. */
function placeFamilies(planning: Planning) {
  const { automatic, people, rooms, settled, taken, ties, waiting } = planning;
  const roomsOf = roomFinder(automatic);
  const strangers = new Set<RoomPerson>();
  const moving: FamilyRooms["rooms"][] = [];
  for (const everyone of openFamilies(planning)) {
    const couples = couplesAmong(
      everyone.filter((person) => !isKnownChild(person)),
      ties
    );
    const bonds = { couples, ties };
    const full = everyone.some(isKnownChild) ? [] : fullRoomsOf(everyone, roomsOf(everyone), bonds);
    keepRooms(planning, full);
    const stay = new Set(full.flatMap(({ memberIds }) => memberIds));
    const family = everyone.filter(({ id }) => !stay.has(id));
    const plan = planFamily(family, couples, ties);
    for (const child of plan.childrenLeft) {
      waiting.set(child.id, whyChildWaits(child, { people, settled }));
    }
    for (const person of plan.grownUpsLeft) {
      strangers.add(person);
    }
    const ids = new Set(family.map(({ id }) => id));
    const own = roomsOf(family);
    if (familyStays(plan, own, { bonds, family: ids, people })) {
      keepRooms(planning, own);
    } else {
      moving.push(plan.rooms);
    }
  }
  // A family that moves keeps the name of a room it had to itself; strangers keep theirs.
  const strangerIds = new Set([...strangers].map(({ id }) => id));
  const familyOnly = automatic.filter(({ memberIds }) =>
    memberIds.every((id) => !strangerIds.has(id))
  );
  const familyRoomsOf = roomFinder(familyOnly);
  for (const move of moving) {
    rooms.push(...keepNames(move, familyRoomsOf(move.flatMap(({ members }) => members)), taken));
  }
  return strangers;
}

/**
 * Whether somebody recorded with this person may be the one they share with: a couple that is not
 * clear, or whose other half has another place, or a man and a woman who only travel together.
 */
function hasUnsureCompanion(person: RoomPerson, people: People, ties: Ties) {
  return (
    ties.hasPartner(person) ||
    membersOf([...(ties.links.get(person.id) ?? [])], people).some(
      (other) =>
        !isKnownChild(other) && names("companionIds", person, other) && !ties.isTied(person, other)
    )
  );
}

/** Men with men and women with women, by kind of room. A Single needs nobody. */
function placeStrangers(planning: Planning, strangers: ReadonlySet<RoomPerson>) {
  const { automatic, everybody, people, rooms, taken, ties, waiting } = planning;
  const guardians = guardiansNamed(people);
  const pools = new Map<string, RoomPerson[]>();
  for (const person of everybody.filter((candidate) => strangers.has(candidate))) {
    const isSingle = person.roomType === "Single";
    const why = isSingle
      ? null
      : (whyNotWithStrangers(person, guardians.has(person.id)) ??
        (hasUnsureCompanion(person, people, ties) ? "companion_to_check" : null));
    if (why) {
      waiting.set(person.id, why);
    } else {
      const pool = isSingle ? "Single" : `${person.roomType} ${person.gender}`;
      pools.set(pool, [...(pools.get(pool) ?? []), person]);
    }
  }
  for (const pool of pools.values()) {
    const plan = planStrangers(pool, automatic, taken);
    rooms.push(...plan.rooms);
    for (const id of plan.left) {
      waiting.set(id, "nobody_to_share_with");
    }
  }
}

/** The rooms of one group, and why each person without one waits. `people` come in a fixed order. */
export function planRooms(
  everybody: readonly RoomPerson[],
  places: ReadonlyMap<string, RoomPlace>
): RoomPlan {
  const planning = startPlan(everybody, places);
  placeStrangers(planning, placeFamilies(planning));
  return { rooms: planning.rooms, waiting: planning.waiting };
}
