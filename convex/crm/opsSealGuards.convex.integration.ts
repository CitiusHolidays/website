import { afterEach, describe, expect, test, vi } from "vitest";
import { stubServer } from "../../test-helpers/fakeGoogleDrive";
import {
  ACCOUNT,
  endHarness,
  type MadeUpPassport,
  passportPage,
  person,
  type TripHarness,
  tripHarness,
} from "../../test-helpers/tripPassportHarness";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { encryptPassportFields, passportNumberFacts } from "../lib/encryption";

/** Last check: guards on what is deleted, listed or renamed that no test noticed. Made-up people only. */
afterEach(endHarness);

const DAY = 24 * 60 * 60 * 1000;

async function night(h: TripHarness, at: number) {
  vi.setSystemTime(at);
  await h.t.mutation(internal.crm.retention.passportScans.purgeExpired, {});
  await h.settle();
}

/** Somebody with a passport that was typed, or came from a sheet, without a picture. */
async function typed(
  h: TripHarness,
  jobCardId: Id<"jobCards">,
  { given, number, surname }: MadeUpPassport,
  dates: Pick<Doc<"passportDetails">, "createdAt" | "importedAt">
) {
  const travellerId = await h.traveller(jobCardId, {
    fullName: `${given} ${surname}`,
    givenName: given,
    surname,
    updatedAt: dates.createdAt,
  });
  await h.t.run((ctx) =>
    ctx.db.insert("passportDetails", {
      ...dates,
      ...passportNumberFacts(number),
      createdBy: "synthetic",
      encryptedPayload: encryptPassportFields({ dateOfBirth: "1950-01-01", number }),
      status: "Received",
      travellerId,
      updatedAt: dates.createdAt,
    })
  );
}

describe("after a trip that is long over, for 14 days", () => {
  const over = (h: TripHarness) =>
    h.jobCard({ travelEndDate: "2026-02-12", travelStartDate: "2026-02-01" });

  test("a passport somebody typed lately stays", async () => {
    const h = await tripHarness();
    const now = Date.now();
    await typed(h, await over(h), person(1), { createdAt: now });
    await night(h, now + 13 * DAY);
    expect(await h.all("passportDetails")).toHaveLength(1);
    await night(h, now + 15 * DAY);
    expect(await h.all("passportDetails")).toEqual([]);
  });

  test("an old passport with values a sheet brought lately stays", async () => {
    const h = await tripHarness();
    const now = Date.now();
    await typed(h, await over(h), person(1), { createdAt: now - 60 * DAY, importedAt: now });
    await night(h, now + 13 * DAY);
    expect(await h.all("passportDetails")).toHaveLength(1);
    await night(h, now + 15 * DAY);
    expect(await h.all("passportDetails")).toEqual([]);
  });

  test("a passport that waits since lately stays, when the old one of the same person goes", async () => {
    const h = await tripHarness();
    const now = Date.now();
    const jobCardId = await over(h);
    await typed(h, jobCardId, person(1), { createdAt: now - 60 * DAY });
    await h.drop(jobCardId, [passportPage(person(1))]);
    expect(await h.waiting(jobCardId)).toHaveLength(1);
    await night(h, now + DAY);
    expect(await h.all("passportDetails")).toEqual([]);
    expect(await h.waiting(jobCardId)).toHaveLength(1);
    expect(await h.blobs()).toHaveLength(1);
  });
});

/** Live with a trip in Drive. What runs after `onCopy` is another server with a copy of its database. */
async function live() {
  const h = await tripHarness();
  const trip = await h.jobCard();
  await h.drop(trip, [passportPage(person(1))]);
  const [folder] = h.drive.folders();
  const [file] = await h.all("tripPassportFiles");
  const asked: string[] = [];
  const onCopy = () => {
    vi.stubEnv("CONVEX_SITE_URL", "https://copy.convex.site");
    stubServer(vi.stubEnv, "development");
    h.drive.state.beforeRequest = (url) => {
      const { pathname, searchParams } = new URL(url);
      asked.push([pathname, ...searchParams.values()].join(" "));
    };
  };
  const rowOf = async () => {
    const [row] = await h.t.run((ctx) =>
      ctx.db
        .query("tripPassportFolders")
        .withIndex("by_jobCardId", (q) => q.eq("jobCardId", trip))
        .collect()
    );
    return row._id;
  };
  return { asked, file, folder, h, onCopy, rowOf, trip };
}

describe("a copy of live's database on another server leaves alone, in Drive,", () => {
  test("a folder of live's that is empty, when the trip is erased", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.t.mutation(internal.crm.tripPassportFolders.want, { jobCardId: trip });
    await h.settle();
    const before = h.drive.folders();
    expect(before).toHaveLength(1);
    vi.stubEnv("CONVEX_SITE_URL", "https://copy.convex.site");
    stubServer(vi.stubEnv, "development");
    await h.t.mutation(internal.crm.tripPassportCleanup.eraseTripStep, { jobCardId: trip });
    await h.settle();
    expect(h.drive.folders()).toEqual(before);
  });

  test("the name of a folder that is due for another one", async () => {
    const { asked, folder, h, onCopy, rowOf, trip } = await live();
    const id = await rowOf();
    await h.t.run(async (ctx) => {
      await ctx.db.patch("jobCards", trip, { clientName: "Another Name" });
      await ctx.db.patch("tripPassportFolders", id, { nextAttemptAt: Date.now() });
    });
    onCopy();
    await h.t.action(internal.crm.tripPassportActions.tendFolders, {});
    expect(h.drive.folders()).toEqual([folder]);
    expect(asked.filter((url) => url.includes(folder.id))).toEqual([]);
  });

  test("what lies in a folder: it is not even listed", async () => {
    const { asked, folder, h, onCopy } = await live();
    h.drive.addFile(folder.id, {
      id: "new-one",
      mimeType: "image/jpeg",
      name: "new.jpg",
      ocrText: passportPage(person(2)),
    });
    onCopy();
    await h.sweep();
    expect(asked.filter((url) => url.includes(`'${folder.id}'`))).toEqual([]);
    expect(await h.all("travellers")).toHaveLength(1);
  });

  test("the name of a file that is due for another one", async () => {
    const { file, folder, h, onCopy } = await live();
    const before = h.drive.filesIn(folder.id);
    await h.t.run(async (ctx) => {
      if (file.travellerId) {
        await ctx.db.patch("travellers", file.travellerId, { surname: "ANOTHER" });
      }
      await ctx.db.patch("tripPassportFiles", file._id, {
        attempts: 0,
        dueAt: Date.now(),
        renameDue: true,
      });
    });
    onCopy();
    await h.sweep();
    expect(h.drive.filesIn(folder.id)).toEqual(before);
  });

  test("a file that waits to be fetched: it is not fetched, and says so", async () => {
    const { asked, file, h, onCopy } = await live();
    await h.t.run((ctx) =>
      ctx.db.patch("tripPassportFiles", file._id, {
        actorStaffId: undefined,
        attempts: 0,
        driveAccount: ACCOUNT,
        dueAt: Date.now(),
        outcome: undefined,
        status: "fetching",
        travellerId: undefined,
        undo: undefined,
      })
    );
    onCopy();
    await h.sweep();
    expect(asked.filter((url) => url.includes(`/${file.driveFileId}`))).toEqual([]);
    expect(await h.all("tripPassportFiles")).toMatchObject([
      { failureCode: "file_gone_from_drive", status: "failed" },
    ]);
  });
});
