import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { installImportEncryptionKey } from "../../test-helpers/passengerImportHarness";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";

installImportEncryptionKey();

const ISSUER = "https://export-validity.test";
const NOW = Date.parse("2026-12-26T09:00:00Z");
const JOB_DATE = "2027-03-01";
const BATCH_DATE = "2027-05-10";

async function setup({ jobDate }: { jobDate?: string } = {}) {
  const t = convexTest({ modules, schema });
  const jobCardId = await t.run(async (ctx) => {
    const staffId = await ctx.db.insert("staffUsers", {
      active: true,
      authUserId: `${ISSUER}|ops`,
      createdAt: NOW,
      email: "ops@export-validity.test",
      emailNormalized: "ops@export-validity.test",
      name: "Synthetic Ops Lead",
      roles: ["Operations Head"],
      updatedAt: NOW,
    });
    return await ctx.db.insert("jobCards", {
      clientName: "Synthetic group",
      confirmedPax: 4,
      createdAt: NOW,
      createdBy: `${ISSUER}|ops`,
      jobCode: "JC/VALID/001/26-27",
      operationsOwnerId: staffId,
      status: "Open",
      travelStartDate: jobDate,
      updatedAt: NOW,
    });
  });
  const ops = t.withIdentity({
    email: "ops@export-validity.test",
    issuer: ISSUER,
    subject: "ops",
    tokenIdentifier: `${ISSUER}|ops`,
  });
  const access = await ops.query(api.crm.staff.getMyPortalAccess, {});
  if (!access) {
    throw new Error("missing access");
  }
  return { access, jobCardId, ops, t };
}

type Harness = Awaited<ReturnType<typeof setup>>;

const addBatch = (f: Harness, code: string, travelStartDate?: string) =>
  f.t.run((ctx) =>
    ctx.db.insert("travelBatches", {
      batchCode: code,
      batchReference: `JC/VALID/001/26-27 / ${code}`,
      confirmedPax: 2,
      createdAt: NOW,
      createdBy: `${ISSUER}|ops`,
      jobCardId: f.jobCardId,
      status: "Open",
      travelStartDate,
      updatedAt: NOW,
    })
  );

async function addTraveller(
  f: Harness,
  fullName: string,
  extra: { travelBatchId?: string; travelDate?: string } = {}
) {
  const { id } = await f.ops.mutation(api.crm.travellers.create, {
    foodPreference: "Veg",
    fullName,
    guestType: "Client",
    jobCardId: f.jobCardId,
    paymentType: "Company Paid",
    roomType: "Twin",
    visaRequired: false,
    ...extra,
  });
  return id;
}

async function exportedTravelDates(f: Harness) {
  const page = await f.t.query(internal.crm.imports.getPassengerExportSourcePage, {
    access: f.access,
    exportKind: "passport",
    jobCardId: f.jobCardId,
    paginationOpts: { cursor: null, numItems: 10 },
    verifiedPassportsOnly: false,
  });
  return Object.fromEntries(page.page.map((source) => [source.fullName, source.travelDate]));
}

describe("the travel date behind PP Valid for Travel", () => {
  test("is the Travel Batch's, then the Job Card's, then the traveller's own", async () => {
    const f = await setup({ jobDate: JOB_DATE });
    // Adding a traveller copies the Job Card's date onto it, and moving the trip leaves that copy.
    const staleCopy = "2026-12-28";
    await addTraveller(f, "In dated batch", {
      travelBatchId: await addBatch(f, "B01", BATCH_DATE),
      travelDate: staleCopy,
    });
    await addTraveller(f, "In undated batch", {
      travelBatchId: await addBatch(f, "B02"),
      travelDate: staleCopy,
    });
    await addTraveller(f, "Without a batch", { travelDate: staleCopy });

    expect(await exportedTravelDates(f)).toEqual({
      "In dated batch": BATCH_DATE,
      "In undated batch": JOB_DATE,
      "Without a batch": JOB_DATE,
    });
  });

  test("falls to the traveller's own date, then to nothing, on an undated Job Card", async () => {
    const f = await setup();
    await addTraveller(f, "With own date", { travelDate: "2027-04-02" });
    await addTraveller(f, "Without any date");

    expect(await exportedTravelDates(f)).toEqual({
      "With own date": "2027-04-02",
      "Without any date": "",
    });
  });
});

describe("importing an exported passport sheet back", () => {
  test("a No leaves the passport received, with its expiry date", async () => {
    const f = await setup({ jobDate: JOB_DATE });
    const commit = (passportStatus: string, expectedTravellerId?: Id<"travellers">) =>
      f.t.mutation(internal.crm.imports.commitPassengerImportRow, {
        access: f.access,
        expectedTravellerId,
        jobCardId: f.jobCardId,
        row: {
          encryptedPassportPayload: "synthetic-payload",
          foodPreference: "Veg",
          fullName: "ERIKSSON ANNA MARIA",
          guestType: "Client",
          id: "Passport:2",
          importKey: "passport:L898902C3",
          importKind: "passport",
          passportExpiryDate: "2027-03-20",
          passportNumberHash: "synthetic-hash",
          passportStatus,
          paymentType: "Company Paid",
          roomType: "Twin",
          sourceRowNumber: 2,
          sourceSheet: "Passport",
          visaRequired: false,
        },
      });
    // The sheet parser reads Yes and blank as Received, and No as Pending.
    const received = await commit("Received");
    if (!("travellerId" in received)) {
      throw new Error("expected a saved row");
    }
    const { travellerId } = received;
    expect(await commit("Pending", travellerId)).toMatchObject({ failed: 0, updated: 1 });

    expect(await f.t.run((ctx) => ctx.db.get("travellers", travellerId))).toMatchObject({
      passportExpiryDate: "2027-03-20",
      passportStatus: "Received",
    });
  });
});
