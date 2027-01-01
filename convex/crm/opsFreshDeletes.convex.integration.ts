import { afterEach, describe, expect, test } from "vitest";
import { passportBytes } from "../../test-helpers/fakeGoogleDrive";
import {
  endHarness,
  passportPage,
  person,
  smudgedPage,
  type TripHarness,
  tripHarness,
} from "../../test-helpers/tripPassportHarness";
import { api, internal } from "../_generated/api";

/** Deletes that must not hit somebody else's things. Made-up people only. */
afterEach(endHarness);

const queued = (h: TripHarness) =>
  h.t.run(async (ctx) =>
    (await ctx.db.query("tripPassportDriveDeletions").collect()).map((row) => row.driveFileId)
  );
const fields = (index: number) => {
  const { birth, expiry = "2033-06-01", number, sex } = person(index);
  return { dateOfBirth: birth, expiryDate: expiry, nationality: "IND", number, sex };
};

describe("deleting one person", () => {
  test("leaves the waiting passport of somebody else, whose number was typed on them by mistake", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    const wrong = await h.traveller(trip, { fullName: "Arun Kapoor" });
    await h.drop(trip, [smudgedPage(person(9))]);
    const [other] = await h.waiting(trip);
    await h.as("operations").action(api.crm.tripPassportActions.settlePassport, {
      fields: fields(3),
      fileId: other.id,
      givenNames: "Arun",
      revision: other.revision,
      surname: "Kapoor",
      target: { kind: "existing", travellerId: wrong },
    });
    await h.drop(trip, [passportPage(person(3))]);
    expect((await h.waiting(trip)).map(({ reason }) => reason.code)).toEqual([
      "number_on_other_name",
    ]);
    await h.as("operations").mutation(api.crm.travellers.remove, { travellerId: wrong });
    await h.settle();
    expect(await h.waiting(trip)).toHaveLength(1);
  });
});

describe("somebody's own file in the folder", () => {
  test("stays theirs after staff drop the same picture on the trip", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.t.mutation(internal.crm.tripPassportFolders.want, { jobCardId: trip });
    await h.settle();
    const page = passportPage(person(4));
    h.drive.addFile(h.drive.folders()[0].id, {
      bytes: passportBytes(page),
      id: "client-file",
      isOurs: false,
      mimeType: "image/jpeg",
      name: "x.jpg",
      ocrText: "nothing to read",
    });
    await h.sweep();
    const [file] = await h.all("tripPassportFiles");
    // As after four readings that failed.
    await h.t.run((ctx) =>
      ctx.db.patch("tripPassportFiles", file._id, { failureCode: "read_failed", status: "failed" })
    );
    await h.drop(trip, [page]);
    const [again] = await h.all("tripPassportFiles");
    expect(again.driveFileId).toBe("client-file");
    await h.as("operations").mutation(api.crm.tripPassports.notForThisTrip, {
      fileId: again._id,
      revision: again.revision,
    });
    expect(await queued(h)).toEqual([]);
  });
});

describe("a late press", () => {
  test("an undo from an old screen leaves what a colleague settled since", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(trip, [passportPage(person(5))]);
    const [file] = await h.all("tripPassportFiles");
    await h.undo(file._id);
    const [listed, [waits]] = await Promise.all([
      h.traveller(trip, { fullName: "Right Person" }),
      h.waiting(trip),
    ]);
    await h.as("ops-head").action(api.crm.tripPassportActions.settlePassport, {
      fields: fields(5),
      fileId: file._id,
      givenNames: "Right",
      revision: waits.revision,
      surname: "Person",
      target: { kind: "existing", travellerId: listed },
    });
    // The first screen still shows the person the CRM had made, and presses once more.
    await h
      .as("operations")
      .mutation(api.crm.tripPassports.undo, { fileId: file._id, revision: file.revision })
      .catch(() => undefined);
    expect(await h.all("passportDetails")).toHaveLength(1);
  });
});

describe("the list to delete by hand", () => {
  test("clearing it forgets only what the Admin was shown", async () => {
    const h = await tripHarness();
    const add = (driveFileId: string) =>
      h.t.run((ctx) =>
        ctx.db.insert("tripPassportDriveDeletions", {
          accountEmail: "left@citius.example",
          attempts: 0,
          createdAt: Date.now(),
          driveFileId,
          exhausted: false,
          kind: "file",
          nextAttemptAt: Date.now(),
        })
      );
    await add("shown");
    const status = await h.as("admin").query(api.crm.googleDriveConnection.getConnectionStatus, {});
    expect(status.leftoverPassports[0].files.map((one) => one.driveFileId)).toEqual(["shown"]);
    await add("came-after");
    await h.as("admin").mutation(api.crm.tripPassportCleanup.clearDeletedByHand, {
      accountEmail: "left@citius.example",
      driveFileIds: status.leftoverPassports[0].files.map((one) => one.driveFileId),
    });
    expect(await queued(h)).toEqual(["came-after"]);
  });
});

describe("a write sent twice", () => {
  test("a converted photo the file has is not answered as unwanted", async () => {
    const h = await tripHarness({ drive: "off" });
    const trip = await h.jobCard();
    const dropId = await h.startDrop(trip, 1);
    await h.send(dropId, passportBytes(passportPage(person(6))));
    const [[file], storageId] = await Promise.all([
      h.all("tripPassportFiles"),
      h.t.run((ctx) => ctx.storage.store(new Blob(["converted"]))),
    ]);
    const step = {
      claim: file.claim,
      fileId: file._id,
      mimeType: "image/jpeg",
      size: 9,
      storageId,
    };
    expect(await h.t.mutation(internal.crm.tripPassportFlow.replaceCopy, step)).toBe(true);
    await h.setControl("files.trip_passports", "disabled");
    // The first answer was lost. On false the worker deletes this copy, the only one there is.
    expect(await h.t.mutation(internal.crm.tripPassportFlow.replaceCopy, step)).toBe(true);
  });
});
