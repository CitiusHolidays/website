import { describe, expect, test } from "bun:test";
import type { RoomTypeLabel } from "../../lib/roomTypes";
import { fitsRoom, planRooms, type RoomPerson, type RoomPlace } from "./roomPlan";

const person = (id: string, fields: Partial<RoomPerson> = {}): RoomPerson => ({
  companionIds: [],
  gender: "men",
  guardianIds: [],
  id,
  isMinor: false,
  roomType: "Twin",
  sharesWithIds: [],
  ...fields,
});
const woman = (id: string, fields: Partial<RoomPerson> = {}) =>
  person(id, { gender: "women", ...fields });
const child = (id: string, guardianIds: string[], fields: Partial<RoomPerson> = {}) =>
  person(id, { guardianIds, isMinor: true, ...fields });

const place = (
  room: string | null,
  by: RoomPlace["by"] = "automatic",
  kind: RoomTypeLabel = "Twin"
): RoomPlace => ({ by, kind, room });

const inOrder = (words: readonly string[]) =>
  [...words].sort((left, right) => left.localeCompare(right));

function plan(people: RoomPerson[], places: Record<string, RoomPlace> = {}) {
  const { rooms, waiting } = planRooms(people, new Map(Object.entries(places)));
  return {
    rooms: inOrder(
      rooms.map(({ memberIds, room }) => `${room ?? "new"}: ${inOrder(memberIds).join(" ")}`)
    ),
    waiting: Object.fromEntries(waiting),
  };
}

const FAMILY = [person("dad"), woman("mum"), child("kid", ["dad", "mum"])];

describe("Who shares a room", () => {
  test("A couple with their child, two single men and one woman", () => {
    expect(plan([...FAMILY, person("tom"), person("raj"), woman("lea")])).toEqual({
      rooms: ["new: dad kid mum", "new: raj tom"],
      waiting: { lea: "nobody_to_share_with" },
    });
  });

  test("Two children do not fit beside a couple: each parent takes one when they have the beds", () => {
    const children = [child("kid", ["dad", "mum"]), child("tot", ["dad", "mum"])];
    expect(plan([person("dad"), woman("mum"), ...children]).rooms).toEqual([
      "new: dad kid",
      "new: mum tot",
    ]);
    // Children without a bed of their own do not pay for a second room.
    const small = children.map((one) => ({ ...one, roomType: "Child with Bed" as const }));
    expect(plan([person("dad"), woman("mum"), ...small])).toEqual({
      rooms: ["new: dad kid mum"],
      waiting: { tot: "family_too_big_for_room" },
    });
  });

  test("A child never goes to a stranger: it waits, and says why", () => {
    expect(
      plan([
        person("tom"),
        child("alone", []),
        child("other", ["elsewhere"]),
        person("solo", { roomType: "Single" }),
        child("kid", ["solo"]),
        child("own", ["tom"], { roomType: "Single" }),
      ])
    ).toEqual({
      rooms: ["new: solo"],
      waiting: {
        alone: "child_without_guardian",
        kid: "guardian_in_single_room",
        other: "guardian_not_in_group",
        own: "child_has_single_room",
        tom: "nobody_to_share_with",
      },
    });
  });

  test("Nobody of unrecorded age or gender is put with a stranger; Single needs neither", () => {
    expect(
      plan([
        person("tom"),
        person("raj", { gender: null }),
        person("sam", { isMinor: undefined }),
        person("one", { gender: null, isMinor: undefined, roomType: "Single" }),
      ])
    ).toEqual({
      rooms: ["new: one"],
      waiting: {
        raj: "gender_not_recorded",
        sam: "age_not_recorded",
        tom: "nobody_to_share_with",
      },
    });
  });

  test("Rooms are made by kind, and strangers only get full ones", () => {
    const three = ["a", "b", "c", "d"].map((id) => person(id, { roomType: "Triple" }));
    expect(plan([...three, person("e"), person("f", { roomType: "Double" })])).toEqual({
      rooms: ["new: a b c"],
      waiting: {
        d: "nobody_to_share_with",
        e: "nobody_to_share_with",
        f: "nobody_to_share_with",
      },
    });
  });

  test("A couple by the rooming list shares; a man and a woman who only travel together are asked about", () => {
    expect(plan([person("ravi", { sharesWithIds: ["asha"] }), woman("asha")]).rooms).toEqual([
      "new: asha ravi",
    ]);
    expect(plan([person("ravi", { companionIds: ["asha"] }), woman("asha")])).toEqual({
      rooms: [],
      waiting: { asha: "companion_to_check", ravi: "companion_to_check" },
    });
    const doubles = { roomType: "Double" as const };
    expect(
      plan([person("ravi", { companionIds: ["asha"], ...doubles }), woman("asha", doubles)]).rooms
    ).toEqual(["new: asha ravi"]);
    // Two friends come before two strangers.
    expect(
      plan([person("a"), person("b", { companionIds: ["d"] }), person("c"), person("d")]).rooms
    ).toEqual(["new: a c", "new: b d"]);
  });
});

describe("Every pair in a room belongs together", () => {
  const double = { roomType: "Double" as const };

  test("a couple goes together before the wife's friend, whoever was added first", () => {
    const people = [
      person("husband", double),
      woman("friend", { companionIds: ["wife"] }),
      woman("wife", { companionIds: ["husband"], ...double }),
    ];
    const answer = { rooms: ["new: husband wife"], waiting: { friend: "nobody_to_share_with" } };
    expect(plan(people)).toEqual(answer);
    expect(plan([...people].reverse())).toEqual(answer);
  });

  test("cousins with one grandmother: each parent has their own child, and she waits", () => {
    const people = [
      woman("mother"),
      person("father"),
      woman("granny"),
      child("kid", ["mother", "granny"]),
      child("cousin", ["granny", "father"]),
    ];
    expect(plan(people)).toEqual({
      rooms: ["new: cousin father", "new: kid mother"],
      waiting: { granny: "companion_to_check" },
    });
  });

  test("one man recorded with two women: staff say who shares", () => {
    expect(
      plan([
        person("ravi", { companionIds: ["asha", "bela"], ...double }),
        woman("asha", double),
        woman("bela", double),
      ])
    ).toEqual({
      rooms: [],
      waiting: {
        asha: "companion_to_check",
        bela: "companion_to_check",
        ravi: "companion_to_check",
      },
    });
    // The rooming list is surer than travelling together.
    expect(
      plan([
        person("ravi", { companionIds: ["asha"], sharesWithIds: ["bela"], ...double }),
        woman("asha", double),
        woman("bela", double),
      ])
    ).toEqual({ rooms: ["new: bela ravi"], waiting: { asha: "companion_to_check" } });
  });

  test("three who share by the rooming list fill one Triple", () => {
    const triple = { roomType: "Triple" as const };
    expect(
      plan([
        person("a", { sharesWithIds: ["b", "c"], ...triple }),
        person("b", triple),
        person("c", triple),
      ]).rooms
    ).toEqual(["new: a b c"]);
  });

  test("a child is not put beside a friend of the mother", () => {
    expect(
      plan([
        woman("friend", { companionIds: ["mother"] }),
        woman("mother"),
        child("kid", ["mother"]),
      ])
    ).toEqual({ rooms: ["new: kid mother"], waiting: { friend: "nobody_to_share_with" } });
  });

  test("somebody whose other half staff put elsewhere is asked about, not put with a stranger", () => {
    const people = [person("dad", { sharesWithIds: ["mum"] }), woman("mum"), woman("lea")];
    expect(plan(people, { dad: place("Room 9", "staff") }).waiting).toEqual({
      lea: "nobody_to_share_with",
      mum: "companion_to_check",
    });
  });

  test("a wrong pair from before is taken apart, and the couple gets the room", () => {
    const people = [
      person("husband", double),
      woman("friend", { companionIds: ["wife"] }),
      woman("wife", { companionIds: ["husband"], ...double }),
    ];
    const before = place("Room 1", "automatic", "Double");
    expect(plan(people, { friend: before, husband: before }).rooms).toEqual(["new: husband wife"]);
  });
});

describe("What changes when something changes", () => {
  const twoRooms = {
    a: place("Room 1"),
    b: place("Room 1"),
    c: place("Room 2"),
    d: place("Room 2"),
  };
  const men = ["a", "b", "c", "d"].map((id) => person(id));

  test("Nothing, when everything is right", () => {
    expect(plan(men, twoRooms)).toEqual({ rooms: ["Room 1: a b", "Room 2: c d"], waiting: {} });
  });

  test("One person staff moved stays there; late people share with who was left", () => {
    const moved = { ...twoRooms, a: place("Room 9", "staff") };
    expect(plan([...men, person("late")], moved)).toEqual({
      rooms: ["Room 1: b late", "Room 2: c d", "Room 9: a"],
      waiting: {},
    });
    expect(plan([...men, person("late"), person("later")], moved).waiting).toEqual({
      later: "nobody_to_share_with",
    });
  });

  test("One cancels: only that room changes, and two half rooms become one", () => {
    expect(plan(men.slice(1), twoRooms)).toEqual({
      rooms: ["Room 2: c d"],
      waiting: { b: "nobody_to_share_with" },
    });
    expect(
      plan(
        [men[1], men[3]].flatMap((one) => one ?? []),
        twoRooms
      ).rooms
    ).toEqual(["Room 1: b d"]);
  });

  test("One of ten friends cancels: the other rooms stay", () => {
    const friends = Array.from({ length: 10 }, (_, index) =>
      person(`f${index}`, { companionIds: index ? ["f0"] : ["f1"] })
    );
    const places = Object.fromEntries(
      friends.map(({ id }, index) => [id, place(`Room ${Math.floor(index / 2) + 1}`)])
    );
    expect(plan(friends.slice(0, 9), places)).toEqual({
      rooms: ["Room 1: f0 f1", "Room 2: f2 f3", "Room 3: f4 f5", "Room 4: f6 f7"],
      waiting: { f8: "nobody_to_share_with" },
    });
  });

  test("A guardian recorded late takes the child in; the stranger keeps the room if somebody comes", () => {
    const places = { dad: place("Room 1"), tom: place("Room 1") };
    expect(plan([...FAMILY, person("tom"), person("raj")], places).rooms).toEqual([
      "new: dad kid mum",
      "Room 1: raj tom",
    ]);
  });

  test("Staff set a room: nobody is added to it, nobody taken out", () => {
    const places = { a: place("Room 1", "staff"), b: place("Room 1", "staff") };
    // A woman beside a man: a person decided it.
    expect(plan([person("a"), woman("b"), person("c")], places)).toEqual({
      rooms: ["Room 1: a b"],
      waiting: { c: "nobody_to_share_with" },
    });
  });

  test("Whoever is there automatically leaves when staff put somebody there they may not share with", () => {
    const man = place("Room 1", "staff");
    expect(plan([person("a"), woman("b"), woman("c")], { a: man, b: place("Room 1") })).toEqual({
      rooms: ["new: b c", "Room 1: a"],
      waiting: {},
    });
    // Another man may stay, and so may somebody the records join to him.
    expect(plan([person("a"), person("b")], { a: man, b: place("Room 1") }).rooms).toEqual([
      "Room 1: a b",
    ]);
    const wife = woman("b", { sharesWithIds: ["a"] });
    expect(plan([person("a"), wife], { a: man, b: place("Room 1") }).rooms).toEqual([
      "Room 1: a b",
    ]);
  });

  test("A child put in a room automatically leaves with its guardian, one put there by staff stays", () => {
    const people = [person("tom"), child("kid", ["gone"])];
    const tom = place("Room 1", "staff");
    expect(plan(people, { kid: place("Room 1"), tom })).toEqual({
      rooms: ["Room 1: tom"],
      waiting: { kid: "guardian_not_in_group" },
    });
    expect(plan(people, { kid: place("Room 1", "staff"), tom }).rooms).toEqual(["Room 1: kid tom"]);
  });

  test("Staff moved the only guardian: the child waits for a person", () => {
    const places = { dad: place("Room 5", "staff"), kid: place("Room 1") };
    expect(plan([person("dad"), child("kid", ["dad"])], places)).toEqual({
      rooms: ["Room 5: dad"],
      waiting: { kid: "guardian_set_by_staff" },
    });
  });

  test("Somebody staff took out of the rooms is not put back", () => {
    expect(plan([person("a"), person("b")], { a: place(null, "staff") })).toEqual({
      rooms: [],
      waiting: { a: "left_out_by_staff", b: "nobody_to_share_with" },
    });
  });
});

/**
 * The pairs of a room nothing speaks for, worked out from the records alone and not with the
 * planner's own rules. The lead's rule: every pair in a room belongs together.
 */
function wrongPairs(members: readonly RoomPerson[], everybody: readonly RoomPerson[]) {
  const guardians = new Set(everybody.flatMap(({ guardianIds }) => guardianIds));
  const names = (left: RoomPerson, right: RoomPerson, list: "companionIds" | "sharesWithIds") =>
    left[list].includes(right.id) || right[list].includes(left.id);
  const belongs = (left: RoomPerson, right: RoomPerson): boolean => {
    const isSameGender = left.gender !== null && left.gender === right.gender;
    const isAdult = (one: RoomPerson) => one.isMinor === false || guardians.has(one.id);
    return (
      names(left, right, "sharesWithIds") ||
      everybody.some(
        ({ guardianIds }) => guardianIds.includes(left.id) && guardianIds.includes(right.id)
      ) ||
      (names(left, right, "companionIds") &&
        (isSameGender || (left.roomType === "Double" && right.roomType === "Double"))) ||
      (isSameGender && isAdult(left) && isAdult(right))
    );
  };
  return members.flatMap((left, index) =>
    members
      .slice(index + 1)
      .filter((right) => {
        const [minor, other] = left.isMinor ? [left, right] : [right, left];
        if (!minor.isMinor) {
          return !belongs(left, right);
        }
        // Beside a child: brothers and sisters, a guardian, or whom a guardian in the room shares with.
        return !(
          other.isMinor ||
          minor.guardianIds.includes(other.id) ||
          members.some((one) => minor.guardianIds.includes(one.id) && belongs(one, other))
        );
      })
      .map((right) => `${left.id}+${right.id}`)
  );
}

/** A small repeatable source of chance. */
function chance(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (state * 48_271) % 2_147_483_647;
    return state % below;
  };
}

test("Any people, any changes: every rule holds and a second run changes nothing", () => {
  const kinds = [
    "Twin",
    "Twin",
    "Double",
    "Triple",
    "Single",
    "Family Room",
    "Child with Bed",
  ] as const;
  for (let seed = 1; seed <= 1500; seed += 1) {
    const pick = chance(seed);
    const people = Array.from({ length: 2 + pick(18) }, (_, index) => {
      const isMinor = [true, true, undefined, false, false, false, false, false][pick(8)];
      return person(`p${index}`, {
        companionIds: pick(5) === 0 ? [`p${pick(20)}`] : [],
        gender: ([null, "men", "women", "men", "women"] as const)[pick(5)] ?? null,
        guardianIds: isMinor ? [`p${pick(20)}`, `p${pick(20)}`].slice(0, 1 + pick(2)) : [],
        isMinor,
        roomType: kinds[pick(kinds.length)] ?? "Twin",
        sharesWithIds: pick(9) === 0 ? [`p${pick(20)}`] : [],
      });
    });
    const byId = new Map(people.map((one) => [one.id, one]));
    // A guardian is a grown-up: the CRM refuses anything else.
    for (const one of people) {
      one.guardianIds = one.guardianIds.filter((id) => byId.get(id)?.isMinor !== true);
    }
    let places = new Map<string, RoomPlace>();
    let everybody = people;
    for (let round = 0; round < 4; round += 1) {
      const { rooms, waiting } = planRooms(everybody, places);
      const staffSet = new Map([...places].filter(([, { by }]) => by === "staff"));
      const seen = new Set<string>();
      let fresh = 100 * (round + 1);
      const next = new Map<string, RoomPlace>();
      for (const { kind, memberIds, room } of rooms) {
        const members = memberIds.flatMap((id) => byId.get(id) ?? []);
        const isTouched = memberIds.some((id) => staffSet.has(id));
        fresh += 1;
        const name = room ?? `Room ${fresh}`;
        for (const member of members) {
          expect(seen.has(member.id)).toBe(false);
          seen.add(member.id);
          next.set(member.id, staffSet.get(member.id) ?? { by: "automatic", kind, room: name });
          if (!isTouched && member.isMinor === true) {
            expect(member.guardianIds.some((id) => memberIds.includes(id))).toBe(true);
          }
        }
        // Two people staff put together may be anybody; every other pair belongs together.
        const pairs = wrongPairs(members, everybody).filter(
          (pair) => !pair.split("+").every((id) => staffSet.has(id))
        );
        expect({ pairs, seed }).toEqual({ pairs: [], seed });
        if (!isTouched) {
          expect(fitsRoom(kind, members)).toBe(true);
          expect(members.length === 1 && kind !== "Single").toBe(false);
        }
      }
      for (const [id, { room }] of staffSet) {
        if (everybody.some((one) => one.id === id)) {
          expect(room === null ? waiting.has(id) : next.get(id)?.room === room).toBe(true);
          if (room === null) {
            next.set(id, place(null, "staff"));
          }
        }
      }
      expect(everybody.every(({ id }) => seen.has(id) !== waiting.has(id))).toBe(true);
      const again = planRooms(everybody, next);
      const roommates = (planned: typeof rooms) =>
        planned.map(({ memberIds }) => [...memberIds].sort().join()).sort();
      expect({ rooms: roommates(again.rooms), seed }).toEqual({ rooms: roommates(rooms), seed });
      expect(again.rooms.every(({ room }) => room !== null)).toBe(true);
      // Then somebody cancels, staff move or take out one person, and one room type changes.
      places = next;
      everybody = everybody.filter(() => pick(10) !== 0);
      const moved = everybody[pick(Math.max(1, everybody.length))];
      if (moved) {
        places.set(
          moved.id,
          place(pick(4) === 0 ? null : `Hand ${round}`, "staff", moved.roomType)
        );
      }
      const changed = everybody[pick(Math.max(1, everybody.length))];
      if (changed) {
        const roomType = kinds[pick(kinds.length)] ?? "Twin";
        byId.set(changed.id, { ...changed, roomType });
        everybody = everybody.map((one) => byId.get(one.id) ?? one);
      }
    }
  }
});
