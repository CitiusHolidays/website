import { fromAny } from "@total-typescript/shoehorn";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { PassportFields } from "../crm/lib/passportFields";
import { encryptBuffer, encryptPassportFields } from "../lib/encryption";
import { givePassport, passportOnScreen, RELEASE } from "./calls.fixture";
import { type Company, openCompany } from "./company.fixture";
import { commandId, currentMoment } from "./moment.fixture";

/**
 * The trip of the made-up company as Operations work on it: passports that came in from Google Drive,
 * people in rooms and a sheet that stopped on the way. Apart from the company itself, so that the
 * pages and calls of everybody else stay as they are without it.
 */

/** A made-up plain picture of one point. */
const PICTURE = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
);
const ACCOUNT = "passports@citius.test";

const idOf = <Table extends "jobCards" | "travellers">(id: string | undefined) =>
  fromAny<Id<Table>, string | undefined>(id);

/** Passports of a trip are taken in once an Admin switches that on. */
async function switchOnPassports({ as }: Company) {
  await as("Admin").mutation(api.crm.settings.applyOperationalChangeSet, {
    ...RELEASE,
    changes: [
      // Passports are only taken in when what deletes them runs as well.
      { expectedRevision: 1, key: "jobs.maintain_google_drive", state: "enabled" },
      { expectedRevision: 1, key: "jobs.purge_passport_scans", state: "enabled" },
      { expectedRevision: 1, key: "files.trip_passports", state: "enabled" },
    ],
    commandId: commandId(70),
    reason: "Made-up company",
    restorationAfterMs: null,
  });
}

/** Google Drive as an Admin connects it, and the passports of a trip with it. */
export async function connectDrive(company: Company) {
  await switchOnPassports(company);
  await company.t.run(async ({ db }) => {
    await db.insert("googleDriveConnections", {
      accountEmail: ACCOUNT,
      connectedAt: currentMoment(),
      encryptedRefreshToken: "made up",
      generation: 1,
      key: "crm",
      status: "connected",
    });
  });
}

interface Arrived {
  fields?: PassportFields;
  row: Partial<Doc<"tripPassportFiles">>;
}

/** Passports that came in and need a person: two in doubt, one not read, one taken off by mistake. */
export async function bringInPassports({ ids, staff, t }: Company) {
  const jobCardId = idOf<"jobCards">(ids.jobCardId);
  const now = currentMoment();
  const made = { createdAt: now, updatedAt: now };
  const files = {
    failed: { row: { failureCode: "photo_unreadable", status: "failed" } },
    namesake: {
      fields: { dateOfBirth: "1987-03-02", nationality: "Indian", number: "Z1000001", sex: "F" },
      row: {
        candidateTravellerIds: [idOf<"travellers">(ids.travellerId)],
        givenNames: "ASHA",
        reason: "similar_name",
        status: "waiting",
        surname: "RAO",
      },
    },
    stranger: {
      fields: {
        dateOfBirth: "1990-07-08",
        expiryDate: "2033-02-03",
        issueDate: "2023-02-04",
        nationality: "Indian",
        number: "Z2000002",
        placeOfBirth: "NASHIK",
        placeOfIssue: "THANE",
        sex: "F",
      },
      row: {
        givenNames: "MEERA",
        reason: "check_digits_wrong",
        reasonFields: ["number"],
        status: "waiting",
        surname: "IYER",
      },
    },
    takenOff: { row: { status: "dismissed" } },
  } satisfies Record<string, Arrived>;
  const counts = {
    completed: 0,
    created: 0,
    dismissed: 1,
    failed: 1,
    processing: 0,
    same: 0,
    waiting: 2,
  };
  return await t.run(async ({ db, storage }) => {
    const dropId = await db.insert("tripPassportDrops", {
      arrived: 4,
      counts,
      createdAt: now,
      createdBy: staff.Operations,
      expected: 4,
      finishedAt: now,
      jobCardId,
      lastActivityAt: now,
      sealedAt: now,
    });
    await db.insert("tripPassportTrips", { counts, jobCardId, updatedAt: now });
    const folders = await db.query("tripPassportFolders").collect();
    const folder = { ...made, attempts: 0, filesInside: 2, jobCardId, status: "ready" as const };
    const old = folders.find((each) => each.jobCardId === jobCardId);
    await (old
      ? db.patch("tripPassportFolders", old._id, folder)
      : db.insert("tripPassportFolders", folder));
    const entries: [string, Id<"tripPassportFiles">][] = [];
    for (const [name, { fields, row }] of Object.entries<Arrived>(files)) {
      // biome-ignore lint/performance/noAwaitInLoops: the ids follow this order
      const storageId = await storage.store(new Blob([new Uint8Array(encryptBuffer(PICTURE))]));
      const id = await db.insert(
        "tripPassportFiles",
        fromAny({
          ...made,
          ...row,
          attempts: 1,
          claim: 1,
          detailsCiphertext: fields && encryptPassportFields(fields),
          dropId,
          inDrive: false,
          jobCardId,
          mimeType: "image/png",
          revision: 1,
          size: PICTURE.length,
          storageId,
        })
      );
      entries.push([name, id]);
    }
    return fromAny<Record<keyof typeof files, Id<"tripPassportFiles">>, unknown>(
      Object.fromEntries(entries)
    );
  });
}

/** Two people get a room by hand, one as "a room each", and the CRM fills in the others. */
async function giveRooms({ as, ids }: Company) {
  const operations = as("Operations");
  const { rooms } = api.crm;
  const travellerId = String(ids.travellerId);
  const jobCardId = String(ids.jobCardId);
  const travelBatchId = String(ids.travelBatchId);
  const each = await operations.mutation(rooms.giveRoomEach, {
    jobCardId,
    travelBatchId,
    travellerIds: [String(ids.plainTravellerId)],
  });
  const moved = await operations.mutation(rooms.moveToRoom, {
    seenRoom: "",
    to: { kind: "newRoom" },
    travellerId,
  });
  const place = { jobCardId, room: moved.room ?? "", travelBatchId };
  const turned = await operations.mutation(rooms.setRoomKind, {
    ...place,
    kind: "Single",
    seenPeople: [travellerId],
  });
  await as("Admin").mutation(api.crm.settings.applyOperationalChangeSet, {
    ...RELEASE,
    changes: [{ expectedRevision: 1, key: "operations.automatic_rooms", state: "enabled" }],
    commandId: commandId(71),
    reason: "Made-up company",
    restorationAfterMs: null,
  });
  await operations.mutation(rooms.fillNow, { agreedTo: 4, jobCardId });
  return { eachRunId: each.runId, moved, place, turned };
}

async function stopSheet({ ids, t }: Company) {
  return await t.run(({ db }) =>
    db.insert("passengerImportOperations", {
      batchTotal: 2,
      completedBatches: 1,
      created: 3,
      errorSummary: { retryable: 0, terminal: 0 },
      failed: 0,
      importKinds: ["traveller"],
      initiatedBy: "https://auth.citius.test|Operations",
      jobCardId: idOf<"jobCards">(ids.jobCardId),
      openState: "stopped",
      processed: 3,
      remaining: 4,
      roomSummary: fromAny({}),
      sourceDigest: "made up",
      startedAt: currentMoment(),
      status: "running",
      total: 7,
      updated: 0,
      updatedAt: currentMoment(),
    })
  );
}

/** The visa desk looked at a passport that ends soon, and Operations noted it. */
async function checkAtVisaDesk(company: Company) {
  const travellerId = String(company.ids.plainTravellerId);
  await givePassport(company, travellerId, "Z3000003");
  return await company.as("Operations").mutation(api.crm.passportCheck.noteVisaDeskCheck, {
    revision: await passportOnScreen(company, travellerId),
    travellerId,
  });
}

/** What the calls of Operations need to name. */
type AtWork = Awaited<ReturnType<typeof goToWork>>;
const MOST_ROUNDS = 40;
/** Search texts and counts of what was just changed catch up, as within a minute on the live site. */
async function catchUp({ t }: Company) {
  const isBehind = () =>
    t.run(async ({ db }) =>
      Boolean(
        (await db.query("crmListSearchDirty").first()) ?? (await db.query("crmMetricDirty").first())
      )
    );
  let behind = await isBehind();
  for (let round = 0; round < MOST_ROUNDS && behind; round += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: one round brings the work of the next
    await t.mutation(internal.crm.listSearch.reconcileDirtyPage, {});
    await t.mutation(internal.crm.metricAggregates.processDirtyUnit, {});
    behind = await isBehind();
  }
}

async function goToWork(company: Company) {
  // First, so that this passport is not also on its way to a folder.
  const { at: notedAt } = await checkAtVisaDesk(company);
  // Without Google Drive, so that an Admin can still connect it here.
  await switchOnPassports(company);
  const files = await bringInPassports(company);
  const rooms = await giveRooms(company);
  const sheetId = await stopSheet(company);
  await catchUp(company);
  return await company.t.run(async ({ db }) => {
    const runs = await db.query("roomFillRuns").collect();
    const change = await db.query("operationalControlChangeSets").order("desc").first();
    return {
      // Only the last change can be undone.
      changeSetId: change?._id ?? "",
      dropId: (await db.query("tripPassportDrops").first())?._id,
      files,
      notedAt,
      rooms,
      runId: runs.find(({ _id }) => _id !== rooms.eachRunId)?._id ?? "",
      sheetId,
    };
  });
}

export interface CompanyAtWork extends Company {
  atWork: AtWork;
}

/** The company for the calls of every function, the ones of Operations too. */
export async function openCompanyAtWork(): Promise<CompanyAtWork> {
  const company = await openCompany();
  return { ...company, atWork: await goToWork(company) };
}
