import { afterEach, expect, test, vi } from "vitest";
import { passportBytes } from "../../test-helpers/fakeGoogleDrive";
import { forRandomCases, type RandomCase } from "../../test-helpers/randomCases";
import {
  endHarness,
  passportPage,
  person,
  smudgedPage,
  type TripHarness,
  tripHarness,
} from "../../test-helpers/tripPassportHarness";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { readPassportPayload } from "./passportDetailsWrite";

afterEach(endHarness);

const PEOPLE = 6;
const TYPED_FOOD = "Vegan" as const;

/** Drive misbehaving for a while: replies lost, calls refused, answers out of order. */
function disturb(h: TripHarness, random: RandomCase) {
  const kind = random.pick(["lost", "refused"] as const);
  const method = random.pick(["DELETE", "PATCH", "POST", "PUT"]);
  h.drive.state.faults.push({
    kind,
    match: (call) => call.method === method,
    times: random.int(1, 4),
  });
  h.drive.state.beforeRequest = async () => {
    for (let turns = random.int(0, 6); turns > 0; turns -= 1) {
      await Promise.resolve();
    }
  };
}

/** Everything that must hold once nothing is left to do. */
async function check(h: TripHarness, trip: Id<"jobCards">, erased: Set<string>) {
  const [travellers, details, files] = await Promise.all([
    h.all("travellers"),
    h.all("passportDetails"),
    h.all("tripPassportFiles"),
  ]);
  // No lost file: each one ended somewhere, with a picture somebody can open.
  for (const file of files) {
    expect(["dismissed", "done", "failed", "waiting"]).toContain(file.status);
    expect(file.inDrive || Boolean(file.storageId)).toBe(true);
    if (file.status === "done") {
      expect(travellers.some((row) => row._id === file.travellerId)).toBe(true);
    }
  }
  // No double person: one passport number, one traveller.
  const numbers = await h.t.run(() =>
    Promise.all(
      details.map(async (row) => (await readPassportPayload(row.encryptedPayload))?.number)
    )
  );
  const known = numbers.filter((number) => number !== undefined);
  expect(new Set(known).size).toBe(known.length);
  // What was deleted stays gone.
  for (const row of travellers) {
    expect(erased.has(row._id)).toBe(false);
  }
  // The numbers on the page are the files.
  const { dropped, processing } = await h.progress(trip);
  expect(dropped).toBe(files.length);
  expect(processing).toBe(0);
  // Drive holds each file once, under one folder.
  expect(h.drive.folders()).toHaveLength(1);
  const inFolder = h.drive.filesIn(h.drive.folders()[0].id).map((file) => file.id);
  const ours = files.flatMap((file) => (file.inDrive ? [file.driveFileId] : []));
  expect(inFolder.slice().sort()).toEqual(ours.slice().sort());
  expect(h.drive.liveTempDocs()).toEqual([]);
  // Nothing in the clear, nothing orphaned.
  const blobs = await h.blobs();
  expect(blobs.some((text) => text.includes("OCR:"))).toBe(false);
  expect(blobs).toHaveLength([...files, ...details].filter((row) => row.storageId).length);
}

test("any order of drops, faults, crashes, edits, undos and deletes keeps the rules", async () => {
  await forRandomCases(12, async (random) => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    const typed = await h.traveller(trip, {
      foodPreference: TYPED_FOOD,
      fullName: `${person(0).given} ${person(0).surname}`,
      specialRequests: "typed by staff",
    });
    const erased = new Set<string>();
    let typedIsThere = true;
    const steps = {
      deadWorker: async () => {
        const lane = await h.t.run((ctx) => ctx.db.query("tripPassportLanes").first());
        if (lane) {
          await h.t.mutation(internal.crm.tripPassportFlow.claimNext, {
            lane: lane.lane,
            turn: lane.turn,
          });
        }
      },
      deleteTraveller: async () => {
        const rows = await h.all("travellers");
        if (rows.length > 0) {
          const row = random.pick(rows);
          erased.add(row._id);
          typedIsThere &&= row._id !== typed;
          await h.as("operations").mutation(api.crm.travellers.remove, { travellerId: row._id });
        }
      },
      disturb: () => Promise.resolve(disturb(h, random)),
      drop: async () => {
        const count = random.int(1, 4);
        const dropId = await h.startDrop(trip, count);
        for (let index = 0; index < count; index += 1) {
          const who = person(random.int(0, PEOPLE - 1));
          const page = random.chance(4) ? smudgedPage(who) : passportPage(who);
          await h.send(dropId, passportBytes(`${page}\nphoto ${random.int(1, 2)}`));
        }
        if (!random.chance(3)) {
          await h.endDrop(dropId);
        }
      },
      edit: async () => {
        const rows = (await h.all("travellers")).filter((row) => row._id !== typed);
        if (rows.length > 0) {
          await h.as("operations").mutation(api.crm.travellers.update, {
            specialRequests: "edited",
            travellerId: random.pick(rows)._id,
          });
        }
      },
      run: () => h.settle(),
      switchOver: async () => {
        await h.setControl("files.trip_passports", "disabled");
        await h.settle();
        await h.setControl("files.trip_passports", "enabled");
      },
      undo: async () => {
        const files = (await h.all("tripPassportFiles")).filter((file) => file.status === "done");
        if (files.length > 0) {
          await h.undo(random.pick(files)._id).catch(() => undefined);
        }
      },
      wait: () => {
        vi.setSystemTime(Date.now() + random.int(1, 20) * 60 * 1000);
        return h.sweep();
      },
    };
    // SAFETY: the object is the literal above, so its keys are exactly these.
    const order = Object.keys(steps) as (keyof typeof steps)[];
    for (let count = random.int(6, 14); count > 0; count -= 1) {
      const step = random.chance(3) ? "drop" : random.pick(order);
      random.note(step);
      await steps[step]();
    }
    h.drive.state.faults.length = 0;
    h.drive.state.beforeRequest = undefined;
    await h.drop(trip, [passportPage(person(1))]);
    for (let rest = 0; rest < 6; rest += 1) {
      vi.setSystemTime(Date.now() + 31 * 60 * 1000);
      await h.sweep();
      await h.t.action(internal.crm.googleDriveMaintenanceActions.maintain, {});
      await h.t.action(internal.crm.tripPassportActions.cleanDrive, {});
      await h.settle();
    }
    await check(h, trip, erased);
    // No value a person typed was changed.
    if (typedIsThere) {
      expect(await h.t.run((ctx) => ctx.db.get("travellers", typed))).toMatchObject({
        foodPreference: TYPED_FOOD,
        fullName: `${person(0).given} ${person(0).surname}`,
        specialRequests: "typed by staff",
      });
    }
    endHarness();
  });
}, 60_000);
