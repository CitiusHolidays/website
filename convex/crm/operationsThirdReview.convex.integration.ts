import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import {
  addPerson,
  NOW,
  peopleIn,
  settle,
  staff,
  switchAutomaticRooms,
  TODAY,
  testDb,
  trip,
} from "./operations.fixture";

/** What the third independent review found: rooms with two staff, old screens, the switch off. */
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
});

async function world(people: [name: string, gender: string][]) {
  const t = testDb();
  const [one, two] = await Promise.all([
    staff(t, "One", ["Operations Head"]),
    staff(t, "Two", ["Operations Head"]),
  ]);
  await switchAutomaticRooms(t, "enabled");
  const jobCardId = await trip(t, "JC-1");
  await one.as.mutation(api.crm.ops.createHotel, { jobCardId, name: "Synthetic Palace" });
  const ids: Record<string, Id<"travellers">> = {};
  for (const [name, gender] of people) {
    ids[name] = await addPerson(one, jobCardId, name, { gender });
  }
  await settle(t);
  const rooms = async () => {
    const found = await one.as.query(api.crm.rooms.getTripRooms, { jobCardId });
    return (found?.groups ?? []).flatMap((group) => group.rooms);
  };
  /** Rooms where a man and a woman are, with how each came there. */
  const mixed = async () =>
    (await rooms())
      .filter(({ people: inside }) => new Set(inside.map(({ gender }) => gender)).size > 1)
      .map(({ people: inside, toLookAt }) => ({
        inside: inside.map(({ fullName, placedBy }) => `${fullName} ${placedBy}`),
        toLookAt,
      }));
  /** `seen`: whom the screen of this person showed in the room; who is in it now when left out. */
  const move = async (who: typeof one, name: string, room: string | null, seen?: string[]) =>
    who.as.mutation(api.crm.rooms.moveToRoom, {
      to: room
        ? {
            kind: "room",
            room,
            seenPeople: seen
              ? seen.map((other) => String(ids[other]))
              : await peopleIn(who, jobCardId, room),
          }
        : { kind: "newRoom" },
      travellerId: ids[name],
    });
  return { ids, jobCardId, mixed, move, one, rooms, t, two };
}

describe("with automatic rooms switched off again", () => {
  test("a man typed into the CRM's room of two women is not left there without a word", async () => {
    const { ids, jobCardId, mixed, one, t } = await world([
      ["Anna", "Female"],
      ["Bela", "Female"],
      ["Carl", "Male"],
    ]);
    await switchAutomaticRooms(t, "disabled");
    await one.as.mutation(api.crm.travellers.update, {
      hotelAllocation: "Room 1",
      travellerId: ids.Carl,
    });
    await settle(t);
    const [group] =
      (await one.as.query(api.crm.tripSteps.getTrip, { jobCardId, today: TODAY })) ?? [];
    const asked = group?.steps
      .flatMap(({ needs }) => needs)
      .some(({ code }) => code === "people_in_room_to_look_at");
    expect((await mixed()).length === 0 || asked).toBe(true);
  });

  test("a gender put right in an automatic room is not left there without a word", async () => {
    const { ids, mixed, one, t } = await world([
      ["Carl", "Male"],
      ["Dave", "Male"],
    ]);
    await switchAutomaticRooms(t, "disabled");
    await one.as.mutation(api.crm.travellers.update, { gender: "Female", travellerId: ids.Dave });
    await settle(t);
    expect((await mixed()).filter(({ toLookAt }) => !toLookAt)).toEqual([]);
  });
});

describe("two staff at once", () => {
  test("a move from an old screen puts nobody beside somebody the screen did not show", async () => {
    const { mixed, move, one, t, two } = await world([
      ["Anna", "Female"],
      ["Bela", "Female"],
      ["Carl", "Male"],
    ]);
    // One sees Anna alone in a new room and wants Bela there. Two has put Carl there and taken Anna out.
    const { room } = await move(one, "Anna", null);
    await settle(t);
    await move(two, "Anna", null);
    await move(two, "Carl", room);
    await settle(t);
    await expect(move(one, "Bela", room, ["Anna"])).rejects.toThrow(
      "The people in Room 2 changed meanwhile"
    );
    await settle(t);
    expect(await mixed()).toEqual([]);
  });

  test("a confirmation from an old screen does not confirm people it did not show", async () => {
    const { ids, jobCardId, mixed, move, one, t, two } = await world([
      ["Anna", "Female"],
      ["Carl", "Male"],
    ]);
    const { room } = await move(one, "Anna", null);
    await settle(t);
    await move(two, "Carl", room);
    await settle(t);
    // One still sees Anna alone.
    await expect(
      one.as.mutation(api.crm.rooms.confirmRoom, {
        jobCardId,
        room: room ?? "",
        seenPeople: [String(ids.Anna)],
      })
    ).rejects.toThrow("Look again");
    expect((await mixed()).map(({ toLookAt }) => toLookAt)).toEqual([true]);
  });

  test("an undo does not take back what a colleague confirmed meanwhile", async () => {
    const { jobCardId, move, one, rooms, t, two, ids } = await world([
      ["Carl", "Male"],
      ["Dave", "Male"],
      ["Anna", "Female"],
    ]);
    // Carl and Dave have it.
    const first = { room: "Room 1" };
    const moved = await move(one, "Anna", null);
    await settle(t);
    // Dave leaves, Anna goes to Carl: Carl stays there by One's choice.
    await move(one, "Dave", null);
    const second = await move(one, "Anna", first.room);
    await settle(t);
    await two.as.mutation(api.crm.rooms.confirmRoom, {
      jobCardId,
      room: first.room,
      seenPeople: await peopleIn(two, jobCardId, first.room),
    });
    const undone = one.as.mutation(api.crm.rooms.undoMove, {
      before: second.before,
      press: second.press,
      seenRoom: first.room,
      travellerId: ids.Anna,
    });
    await expect(undone).rejects.toThrow(
      "The room was changed since, so this traveller stays in Room 1."
    );
    await settle(t);
    const carl = (await rooms()).find(({ people }) =>
      people.some(({ fullName }) => fullName === "Carl")
    );
    expect(moved.room).not.toBe(first.room);
    expect(carl?.room).toBe(first.room);
    expect(carl?.people.map(({ fullName }) => fullName).sort()).toEqual(["Anna", "Carl"]);
  });
});

test("random edits, moves and undos of two staff side by side: no automatic wrong pair", async () => {
  let state = 104_729;
  const pick = (below: number) => {
    state = (state * 48_271) % 2_147_483_647;
    return state % below;
  };
  for (let round = 0; round < 12; round += 1) {
    const names = Array.from({ length: 6 }, (_, index) => `P${index}`);
    const { ids, mixed, move, one, t, two } = await world(
      names.map((name): [string, string] => [name, pick(2) ? "Male" : "Female"])
    );
    const kept: {
      before: Awaited<ReturnType<typeof move>>["before"];
      name: string;
      press: string;
      room: string | null;
    }[] = [];
    // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: a list of things staff do.
    const act = async (who: typeof one) => {
      const name = names[pick(names.length)];
      const kind = pick(5);
      if (kind < 2) {
        const moved = await move(who, name, pick(3) ? `Room ${1 + pick(4)}` : null);
        kept.push({ before: moved.before, name, press: moved.press, room: moved.room });
      } else if (kind === 2) {
        const last = kept.pop();
        if (last) {
          await who.as.mutation(api.crm.rooms.undoMove, {
            before: last.before,
            press: last.press,
            seenRoom: last.room ?? "",
            travellerId: ids[last.name],
          });
        }
      } else if (kind === 3) {
        await who.as.mutation(api.crm.travellers.update, {
          hotelAllocation: `Room ${1 + pick(4)}`,
          travellerId: ids[name],
        });
      } else {
        await who.as.mutation(api.crm.travellers.update, {
          gender: pick(2) ? "Male" : "Female",
          travellerId: ids[name],
        });
      }
    };
    for (let step = 0; step < 8; step += 1) {
      await Promise.allSettled([act(one), act(two)]);
      await settle(t);
      const wrong = (await mixed()).filter(({ inside }) =>
        inside.some((text) => text.endsWith("automatic"))
      );
      expect({ round, step, wrong }).toEqual({ round, step, wrong: [] });
    }
  }
}, 90_000);
