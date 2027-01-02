import { fromAny } from "@total-typescript/shoehorn";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { type Actor, actor, harness, NOW, seed } from "./appTrip.fixture";
import { ALL_ROLES, ROLE_PERMISSIONS } from "./lib/rolePolicy";
import { counts as readCounts, list as readList } from "./recovery";
import { recoveryKindsFor } from "./recoveryKinds";

// Work that got stuck, by kind (F118, F119). Synthetic data only.

type Harness = ReturnType<typeof harness>;
type Kind = "exports" | "imports" | "job_card_clean_up" | "passport_clean_up" | "reminders";
const ISSUER = "https://day-plans.test";
const LONG_AGO = NOW - 60 * 60 * 1000;

const list = async (t: Harness, who: Actor, kind: Kind) =>
  (
    await actor(t, who).query(api.crm.recovery.list, {
      kind,
      paginationOpts: { cursor: null, numItems: 20 },
      referenceNow: NOW,
    })
  ).page;

/** Makes the sales head an Admin, the one role that sees every kind. */
async function withAdmin(t: Harness) {
  await t.run(async (ctx) => {
    const staff = await ctx.db.query("staffUsers").collect();
    const row = staff.find(({ email }) => email.startsWith("sales@"));
    if (!row) {
      throw new Error("No sales head");
    }
    await ctx.db.patch("staffUsers", row._id, { roles: ["Admin"] });
  });
}

function stuckImport(
  t: Harness,
  jobCardId: Id<"jobCards">,
  by: Actor,
  status: "partial" | "running"
) {
  return t.run((ctx) =>
    ctx.db.insert("passengerImportOperations", {
      batchTotal: 2,
      completedBatches: 1,
      created: 40,
      errorSummary: { retryable: 0, terminal: 0 },
      failed: 0,
      importKinds: ["traveller"],
      initiatedBy: `${ISSUER}|${by}`,
      jobCardId,
      processed: 40,
      remaining: 12,
      roomSummary: {},
      sourceDigest: "digest",
      startedAt: LONG_AGO,
      status,
      total: 52,
      updated: 0,
      updatedAt: LONG_AGO,
    })
  );
}

function stuckExport(t: Harness, jobCardId: Id<"jobCards">, status: "completed" | "failed") {
  return t.run((ctx) =>
    ctx.db.insert("passengerExportOperations", {
      attemptCount: 1,
      commandId: "0b0f8a52-3a5c-4f7e-9d7a-0f3f3a0f1c11",
      exportKind: "visa",
      initiatedBy: `${ISSUER}|ops-head`,
      jobCardId,
      rowsProcessed: 7,
      startedAt: LONG_AGO,
      status,
      updatedAt: LONG_AGO,
      verifiedPassportsOnly: true,
    })
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe("what is stuck", () => {
  test("an import says how much is left and leads to its trip, only for who started it", async () => {
    const t = harness();
    const { jobCardId } = await seed(t);
    await stuckImport(t, jobCardId, "ops-head", "partial");
    await stuckImport(t, jobCardId, "ops-other", "partial");
    expect(await list(t, "ops-head", "imports")).toMatchObject([
      {
        count: 12,
        href: `/portal/job-cards/${jobCardId}`,
        retry: null,
        state: "partly_done",
        subject: "JC-DAY-01",
        total: 52,
      },
    ]);
    // They started one, on a trip that is not theirs any more.
    expect(await list(t, "ops-other", "imports")).toEqual([]);
  });

  test("an import shows exactly while rows of its sheet are missing, whatever became of the same sheet", async () => {
    const t = harness();
    const { jobCardId } = await seed(t);
    const [mine, other] = await Promise.all([
      stuckImport(t, jobCardId, "ops-head", "partial"),
      stuckImport(t, jobCardId, "ops-other", "partial"),
    ]);
    const set = (id: typeof mine, fields: Partial<Doc<"passengerImportOperations">>) =>
      t.run((ctx) => ctx.db.patch("passengerImportOperations", id, fields));
    const whole = { processed: 52, remaining: 0 };
    const part = { processed: 40, remaining: 12 };
    const own = {
      everyRowIn: [whole, { status: "partial" }],
      partly: [part, { status: "partial" }],
      stalled: [part, { status: "running" }],
      stalledAtTheEnd: [whole, { status: "running" }],
    } as const;
    const others = {
      anotherSheetWhole: [whole, { sourceDigest: "another", status: "completed" }],
      sameSheetPartly: [part, { sourceDigest: "digest", status: "partial" }],
      sameSheetWhole: [whole, { sourceDigest: "digest", status: "completed" }],
    } as const;
    const shown: string[] = [];
    for (const [mineIs, [rows, fields]] of Object.entries(own)) {
      for (const [otherIs, [otherRows, otherFields]] of Object.entries(others)) {
        await set(mine, { ...rows, ...fields });
        await set(other, { ...otherRows, ...otherFields });
        if ((await list(t, "ops-head", "imports")).length > 0) {
          shown.push(`${mineIs}, ${otherIs}`);
        }
      }
    }
    expect(shown).toEqual([
      "partly, anotherSheetWhole",
      "partly, sameSheetPartly",
      "stalled, anotherSheetWhole",
      "stalled, sameSheetPartly",
    ]);
  });

  // Rows that were refused are not in either, though none is left to do.
  const ROWS = [
    { failed: 0, remaining: 0 },
    { failed: 3, remaining: 0 },
    { failed: 0, remaining: 12 },
    { failed: 3, remaining: 12 },
  ];
  test.each(
    ROWS.flatMap((first) => ROWS.flatMap((second) => ROWS.map((third) => [first, second, third])))
  )("a sheet with rows that are not in is named by a line: %j, %j and %j", async (...tries) => {
    const t = harness();
    const { jobCardId } = await seed(t);
    for (const rows of tries) {
      const id = await stuckImport(t, jobCardId, "ops-head", "partial");
      await t.run((ctx) => ctx.db.patch("passengerImportOperations", id, rows));
    }
    const isIn = tries.some(({ failed, remaining }) => failed + remaining === 0);
    const lines = (await list(t, "ops-head", "imports")).length;
    expect(lines > 0).toBe(!isIn);
  });

  test("work without progress counts as stopped; work under way and finished work do not show", async () => {
    const t = harness();
    const { jobCardId } = await seed(t);
    const id = await stuckImport(t, jobCardId, "ops-head", "running");
    expect(await list(t, "ops-head", "imports")).toMatchObject([{ state: "stopped" }]);
    await t.run((ctx) => ctx.db.patch("passengerImportOperations", id, { updatedAt: NOW - 1000 }));
    expect(await list(t, "ops-head", "imports")).toEqual([]);
    await stuckExport(t, jobCardId, "completed");
    expect(await list(t, "ops-head", "exports")).toEqual([]);
  });

  test("an export offers its own retry with the choice made then", async () => {
    const t = harness();
    const { jobCardId } = await seed(t);
    await stuckExport(t, jobCardId, "failed");
    expect(await list(t, "ops-head", "exports")).toMatchObject([
      { count: 7, retry: { exportKind: "visa", kind: "export", verifiedPassportsOnly: true } },
    ]);
  });

  test("reminders offer a retry until their retries are used up", async () => {
    const t = harness();
    await seed(t);
    await withAdmin(t);
    const id = await t.run((ctx) =>
      ctx.db.insert("portalWorkflowNudgeRuns", {
        checked: 30,
        cursor: null,
        key: "scheduled",
        referenceNow: LONG_AGO,
        sent: 2,
        stage: "tickets",
        startedAt: LONG_AGO,
        status: "failed",
        updatedAt: LONG_AGO,
      })
    );
    expect(await list(t, "sales", "reminders")).toMatchObject([
      { retry: { kind: "reminders", runKey: "scheduled" }, state: "failed" },
    ]);
    await t.run((ctx) => ctx.db.patch("portalWorkflowNudgeRuns", id, { retryCount: 3 }));
    expect(await list(t, "sales", "reminders")).toMatchObject([{ retry: null, state: "used_up" }]);
  });

  test("a passport file Drive would not delete goes back to the clean-up, once a press", async () => {
    const t = harness();
    const { jobCardId } = await seed(t);
    await withAdmin(t);
    const tempDocId = await t.run(async (ctx) => {
      const staff = await ctx.db.query("staffUsers").first();
      if (!staff) {
        throw new Error("No staff");
      }
      const runId = await ctx.db.insert("passportNameScanRuns", {
        attempt: 1,
        createdAt: 0,
        createdBy: staff._id,
        failedFiles: 0,
        folderId: "synthetic-folder",
        heartbeatAt: 0,
        jobCardId,
        moreThanCap: false,
        namedFiles: 0,
        omittedFiles: 0,
        processedFiles: 0,
        startedAt: 0,
        status: "completed",
        totalFiles: 0,
        updatedAt: 0,
      });
      return await ctx.db.insert("passportNameScanTempDocs", {
        accountEmail: "crm-drive@citius.example",
        attempts: 8,
        createdAt: 0,
        driveFileId: "synthetic-file",
        exhausted: true,
        generation: 1,
        nextAttemptAt: LONG_AGO,
        runId,
      });
    });
    const press = (who: Actor) =>
      actor(t, who).mutation(api.crm.recovery.retryPassportFile, { tempDocId });
    const [listed] = await Promise.all([
      list(t, "sales", "passport_clean_up"),
      expect(press("ops-head")).rejects.toThrow("FORBIDDEN"),
    ]);
    expect(listed).toMatchObject([{ count: 8, retry: { kind: "passport_file", tempDocId } }]);
    expect(JSON.stringify(listed)).not.toContain("citius.example");
    await press("sales");
    await press("sales");
    const doc = await t.run((ctx) => ctx.db.get("passportNameScanTempDocs", tempDocId));
    expect(doc).toMatchObject({ attempts: 7, exhausted: false });
    expect(doc?.nextAttemptAt).toBeLessThan(NOW + 1000);
    await expect(
      actor(t, "ops-head").query(api.crm.recovery.list, {
        kind: "passport_clean_up",
        paginationOpts: { cursor: null, numItems: 20 },
        referenceNow: NOW,
      })
    ).rejects.toThrow("FORBIDDEN");
    expect(await list(t, "sales", "passport_clean_up")).toEqual([]);
  });
});

test("each role is shown the kinds it may already work on, and refused the others", async () => {
  const kinds = Object.fromEntries(
    Object.entries(ROLE_PERMISSIONS).map(([role, permissions]) => [
      role,
      recoveryKindsFor({ allowed: true, permissions, roles: [role] }).join(" "),
    ])
  );
  expect(kinds).toMatchInlineSnapshot(`
    {
      "Accounts": "job_card_clean_up",
      "Accounts Head": "job_card_clean_up email",
      "Admin": "imports exports job_card_clean_up email reminders passport_clean_up",
      "Contracting": "",
      "Contracting Cement": "",
      "Contracting Head": "email",
      "Director Cement": "imports exports job_card_clean_up email reminders",
      "Directors": "imports exports job_card_clean_up email reminders",
      "Finance": "",
      "HR": "email",
      "Head of Ticketing": "imports exports email",
      "Operations": "imports exports",
      "Operations Cement": "imports exports",
      "Operations Head": "imports exports job_card_clean_up email",
      "Sales": "",
      "Sales Cement": "",
      "Sales Head": "email",
      "Ticketing": "imports exports",
      "Tour Manager": "",
    }
  `);
  expect(
    recoveryKindsFor({
      allowed: true,
      externalTourManager: true,
      permissions: ["view:visa"],
      roles: ["Tour Manager"],
    })
  ).toEqual([]);
  const t = harness();
  await seed(t);
  for (const kind of ["imports", "exports", "job_card_clean_up", "reminders"] as const) {
    await expect(list(t, "tm", kind)).rejects.toThrow("FORBIDDEN");
  }
});

/** What each kind's own page lets this person read today: ids, or null when it refuses them. */
async function openToday(t: Harness, who: Actor): Promise<Record<Kind | "email", string[] | null>> {
  const me = actor(t, who);
  const ids = async (read: Promise<{ id: string }[]>) =>
    await read.then(
      (rows) => rows.map(({ id }) => id),
      () => null
    );
  const run = () => me.query(api.crm.workflowNudges.getNudgeRun, { runKey: "scheduled" });
  const drive = () => me.query(api.crm.googleDriveConnection.getConnectionStatus, {});
  const emails = () => me.query(api.crm.notificationEmailLedger.listDeliverySummary, {});
  return {
    email: await ids(
      emails().then(({ summaries }) => summaries.map(({ eventId }) => ({ id: eventId })))
    ),
    exports: await ids(
      me.query(api.crm.imports.listMyPassengerExportOperations, { referenceNow: NOW })
    ),
    imports: await ids(
      me.query(api.crm.imports.listMyPassengerImportOperations, { referenceNow: NOW })
    ),
    job_card_clean_up: await ids(
      me.query(api.crm.jobCards.listMyDeletionOperations, { referenceNow: NOW })
    ),
    passport_clean_up: await ids(drive().then(() => [{ id: "drive" }])),
    reminders: await ids(run().then((row) => (row ? [{ id: "scheduled" }] : []))),
  };
}

test.each(ALL_ROLES)(
  "%s reads nothing in Recovery that its own pages do not already open",
  async (role) => {
    const t = harness();
    const { jobCardId } = await seed(t);
    const eventId = await t.run(async (ctx) => {
      const staff = await ctx.db.query("staffUsers").collect();
      const person = staff.find(({ email }) => email.startsWith("ops-head@"));
      if (!person) {
        throw new Error("No person to give the role to");
      }
      await ctx.db.patch("staffUsers", person._id, { roles: [role] });
      const mine = { initiatedBy: `${ISSUER}|ops-head`, startedAt: LONG_AGO };
      await ctx.db.insert("jobCardDeletionOperations", {
        ...mine,
        deletedCount: 3,
        jobCardId: `${jobCardId}-gone`,
        jobCode: "JC-GONE",
        lastProgressAt: LONG_AGO,
        stage: "tickets",
        stageCounts: [],
        status: "failed",
      });
      await ctx.db.insert("portalWorkflowNudgeRuns", {
        checked: 1,
        cursor: null,
        key: "scheduled",
        referenceNow: LONG_AGO,
        sent: 0,
        stage: "tickets",
        startedAt: LONG_AGO,
        status: "failed",
        updatedAt: LONG_AGO,
      });
      // An update for this role, and one for a role this person does not have.
      const events = await Promise.all(
        ([role, role === "HR" ? "Sales" : "HR"] as const).map(async (recipientRole) => {
          const id = await ctx.db.insert("notifications", {
            body: "Synthetic",
            createdAt: LONG_AGO,
            recipientRole,
            title: "Synthetic update",
          });
          await ctx.db.insert("notificationEmailOutbox", {
            attempts: 1,
            body: "Synthetic",
            createdAt: LONG_AGO,
            eventId: id,
            failureCode: "provider_error",
            idempotencyKey: `crm-notification/${id}/synthetic`,
            nextAttemptAt: 0,
            status: "failed",
            title: "Synthetic update",
            updatedAt: LONG_AGO,
          });
          const none = { queued: 0, retrying: 0, sending: 0, sent: 0, skipped: 0 };
          await ctx.db.insert("notificationEmailEventSummaries", {
            ...none,
            eventId: id,
            exhausted: 1,
            total: 1,
            updatedAt: LONG_AGO,
          });
          return id;
        })
      );
      return String(events[0]);
    });
    await stuckImport(t, jobCardId, "ops-head", "partial");
    await stuckExport(t, jobCardId, "failed");
    const today = await openToday(t, "ops-head");
    const found: string[] = [];
    const shown = new Map<string, number>();
    for (const kind of [
      "exports",
      "imports",
      "job_card_clean_up",
      "passport_clean_up",
      "reminders",
    ] as const) {
      const rows = await list(t, "ops-head", kind).catch(() => null);
      if (today[kind] === null) {
        // Refused on its own page: nothing here, and no button.
        expect(rows ?? [], kind).toEqual([]);
        continue;
      }
      if (rows) {
        shown.set(kind, rows.length);
      }
      const ids = kind === "reminders" ? ["scheduled"] : today[kind];
      for (const row of rows ?? []) {
        found.push(kind);
        expect(ids, kind).toContain(row.retry?.kind === "reminders" ? row.retry.runKey : row.id);
      }
    }
    const emails = await actor(t, "ops-head")
      .query(api.crm.emailRetry.listFailed, {
        paginationOpts: { cursor: null, numItems: 20 },
        referenceNow: NOW,
      })
      .then(
        ({ page }) => page.map((row) => row.eventId),
        () => []
      );
    const emailsToday = new Set(today.email);
    expect(emails.every((id) => emailsToday.has(id))).toBe(true);
    // The rows were there to be found, so an empty answer above is a refusal and not a gap.
    const kinds = recoveryKindsFor({
      allowed: true,
      permissions: ROLE_PERMISSIONS[role],
      roles: [role],
    });
    expect(emails).toEqual(kinds.includes("email") ? [eventId] : []);
    // The numbers in the picker: of the same kinds, and as many as each list holds.
    const counts = await actor(t, "ops-head").query(api.crm.recovery.counts, { referenceNow: NOW });
    expect(counts).toEqual(
      kinds.map((kind) => ({
        complete: true,
        count: kind === "email" ? emails.length : (shown.get(kind) ?? 0),
        kind,
      }))
    );
    const mayOpen = new Set<string>(kinds);
    const listed = new Set(found);
    expect(listed.has("reminders")).toBe(mayOpen.has("reminders"));
    expect(listed.has("job_card_clean_up")).toBe(mayOpen.has("job_card_clean_up"));
  }
);

/**
 * Work whose starter's staff record was deleted. Everybody sees their own; what a deleted colleague
 * left shows to Admin and Directors as well (the owner's yes), and a present colleague's to nobody.
 * A kind that somebody else sees, or a new one that nobody sees, fails here.
 */
const LEFT_KINDS = ["exports", "imports", "job_card_clean_up"] as const;
type LeftKind = (typeof LEFT_KINDS)[number];
const SEES_LEFT_WORK = ["Admin", "Directors"];
const STARTERS = [
  "own",
  "deleted",
  "deletedBeforeRecords",
  "deletedOldSignIn",
  "active",
  "switchedOff",
  "signInChanged",
  "signInChangedBeforeRecords",
  "addedAgain",
  // One sign-in that two staff records had, one after the other: the later one is deleted.
  "deletedOfTwo",
  "presentOfTwo",
] as const;
type Starter = (typeof STARTERS)[number];
/** Older work has no staff record on it, and the oldest has the sign-in in its short form. */
const NO_RECORD: readonly Starter[] = [
  "deletedBeforeRecords",
  "deletedOldSignIn",
  "signInChangedBeforeRecords",
];
const SHOWN_AS_LEFT = ["deleted", "deletedBeforeRecords", "deletedOldSignIn", "deletedOfTwo"];
const LATER = LONG_AGO + 1000;

const startedByOf = (starter: Starter) => {
  if (starter === "own") {
    return `${ISSUER}|sales`;
  }
  if (starter === "deletedOfTwo" || starter === "presentOfTwo") {
    return `${ISSUER}|two-records`;
  }
  return starter === "deletedOldSignIn" ? "gone-old" : `${ISSUER}|${starter}`;
};

async function startedWork(
  t: Harness,
  kind: LeftKind,
  work: {
    initiatedBy: string;
    initiatedByStaffId?: Id<"staffUsers">;
    jobCardId: Id<"jobCards">;
    name: string;
    at?: number;
    status?: "completed" | "failed";
  }
) {
  const { at = LONG_AGO, jobCardId, name, status = "failed", ...by } = work;
  await t.run(async (ctx) => {
    if (kind === "imports") {
      await ctx.db.insert("passengerImportOperations", {
        ...by,
        batchTotal: 2,
        completedBatches: 1,
        created: 40,
        errorSummary: { retryable: 0, terminal: 0 },
        failed: 0,
        importKinds: ["traveller"],
        jobCardId,
        processed: 40,
        remaining: status === "failed" ? 12 : 0,
        roomSummary: {},
        sourceDigest: name,
        startedAt: at,
        status: status === "failed" ? "partial" : "completed",
        total: 52,
        updated: 0,
        updatedAt: at,
      });
    } else if (kind === "exports") {
      await ctx.db.insert("passengerExportOperations", {
        ...by,
        attemptCount: 1,
        commandId: name,
        completedAt: status === "completed" ? at : undefined,
        exportKind: "visa",
        jobCardId,
        rowsProcessed: 7,
        startedAt: at,
        status,
        updatedAt: at,
      });
    } else {
      await ctx.db.insert("jobCardDeletionOperations", {
        ...by,
        deletedCount: 3,
        jobCardId: `gone-${name}`,
        jobCode: `JC-${name}`,
        lastProgressAt: at,
        stage: "tickets",
        stageCounts: [],
        startedAt: at,
        status: status === "failed" ? "failed" : "complete",
      });
    }
  });
}

/** One piece of stuck work of every kind by every starter, and the staff record each has or had. */
async function seedStarters(t: Harness) {
  const { jobCardId } = await seed(t);
  const ids = new Map(await hireStarters(t));
  for (const kind of LEFT_KINDS) {
    for (const starter of STARTERS) {
      await startedWork(t, kind, {
        at: starter === "presentOfTwo" ? LONG_AGO - 1000 : LONG_AGO,
        initiatedBy: startedByOf(starter),
        initiatedByStaffId: NO_RECORD.includes(starter) ? undefined : ids.get(starter),
        jobCardId,
        name: starter,
      });
    }
  }
  const viewerId = ids.get("own");
  if (!viewerId) {
    throw new Error("Nobody to look");
  }
  return { jobCardId, viewerId };
}

/** The staff record that each starter has, or had: a deleted one is gone by now. */
async function hireStarters(t: Harness) {
  return await t.run(async (ctx) => {
    const staff = await ctx.db.query("staffUsers").collect();
    const viewer = staff.find(({ email }) => email.startsWith("sales@"));
    if (!viewer) {
      throw new Error("No staff");
    }
    const ids = new Map<Starter, Id<"staffUsers">>([["own", viewer._id]]);
    for (const starter of STARTERS.slice(1)) {
      const changed = starter.startsWith("signInChanged");
      // Nothing links the sign-in of this one to their work: only the staff record on it does.
      const isNewSignIn = changed || starter.endsWith("OfTwo");
      const email = `${starter.toLowerCase()}@day-plans.test`;
      const fields = {
        active: starter !== "switchedOff",
        authUserId: `${ISSUER}|${starter}${isNewSignIn ? "-new" : ""}`,
        createdAt: NOW,
        email,
        emailNormalized: email,
        name: `Synthetic ${starter}`,
        roles: ["Operations Head" as const],
        updatedAt: NOW,
      };
      const id = await ctx.db.insert("staffUsers", fields);
      ids.set(starter, id);
      if (starter.startsWith("deleted") || starter === "addedAgain") {
        await ctx.db.delete("staffUsers", id);
      }
      if (starter === "addedAgain") {
        await ctx.db.insert("staffUsers", fields);
      }
      if (changed) {
        await ctx.db.insert("authIdentityLinks", {
          canonicalAuthUserId: fields.authUserId,
          createdAt: NOW,
          legacyAuthUserId: `${ISSUER}|${starter}`,
          status: "linked",
          updatedAt: NOW,
        });
      }
    }
    return [...ids];
  });
}

/** Every page of a list, as the screen asks for them. */
async function everyPage(t: Harness, kind: LeftKind, numItems = 50) {
  const rows: Awaited<ReturnType<typeof list>> = [];
  let cursor: string | null = null;
  for (let page = 0; page < 40; page += 1) {
    const answer: Awaited<ReturnType<typeof nextPage>> = await nextPage(t, kind, cursor, numItems);
    rows.push(...answer.page);
    if (answer.isDone) {
      return rows;
    }
    cursor = answer.continueCursor;
  }
  throw new Error("The pages do not end");
}
const nextPage = (t: Harness, kind: LeftKind, cursor: string | null, numItems: number) =>
  actor(t, "sales").query(api.crm.recovery.list, {
    kind,
    paginationOpts: { cursor, numItems },
    referenceNow: NOW,
  });

/** Whose work each row is, by its id. */
async function startersOf(t: Harness, rows: readonly { id: string }[]) {
  return await t.run(async (ctx) => {
    // Each piece of work carries the name of its starter: two of them share one sign-in.
    const names = new Map([
      ...(await ctx.db.query("passengerImportOperations").collect()).map(
        ({ _id, sourceDigest }): [string, string] => [_id, sourceDigest]
      ),
      ...(await ctx.db.query("passengerExportOperations").collect()).map(
        ({ _id, commandId }): [string, string] => [_id, commandId]
      ),
      ...(await ctx.db.query("jobCardDeletionOperations").collect()).map(
        ({ _id, jobCode }): [string, string] => [_id, jobCode.replace("JC-", "")]
      ),
    ]);
    const starters = rows.map(({ id }) => names.get(id));
    return starters.map(String).sort();
  });
}

test.each(ALL_ROLES)(
  "%s: own, a deleted and a present colleague's unfinished work",
  async (role) => {
    const t = harness();
    const { viewerId } = await seedStarters(t);
    await t.run((ctx) => ctx.db.patch("staffUsers", viewerId, { roles: [role] }));
    const kinds = recoveryKindsFor({
      allowed: true,
      permissions: ROLE_PERMISSIONS[role],
      roles: [role],
    });
    const counts = await actor(t, "sales").query(api.crm.recovery.counts, { referenceNow: NOW });
    const countOf = new Map(counts.map((count) => [count.kind, count]));
    const expected = SEES_LEFT_WORK.includes(role) ? ["own", ...SHOWN_AS_LEFT].sort() : ["own"];
    for (const kind of LEFT_KINDS) {
      if (!kinds.includes(kind)) {
        await expect(list(t, "sales", kind), kind).rejects.toThrow("FORBIDDEN");
        expect(countOf.has(kind)).toBe(false);
        continue;
      }
      const rows = await everyPage(t, kind);
      const sees = await startersOf(t, rows);
      // A role with the kind but without this trip sees neither; the others see their own.
      if (sees.length === 0) {
        expect(SEES_LEFT_WORK).not.toContain(role);
      } else {
        expect(sees, kind).toEqual(expected);
      }
      expect(countOf.get(kind)).toEqual({
        complete: true,
        count: rows.length,
        kind,
      });
      const left = rows.filter((row) => row.startedByDeleted);
      expect(left).toHaveLength(SEES_LEFT_WORK.includes(role) ? SHOWN_AS_LEFT.length : 0);
      expect(left.every((row) => row.retry === null)).toBe(true);
      // Nobody is named, and nobody's sign-in is given away.
      expect(JSON.stringify(rows)).not.toMatch(/Synthetic|day-plans|gone-old/);
    }
  }
);

test.each(LEFT_KINDS)("%s: the pages of a long list end, and hold every row once", async (kind) => {
  const t = harness();
  const { jobCardId, viewerId } = await seedStarters(t);
  await t.run((ctx) => ctx.db.patch("staffUsers", viewerId, { roles: ["Directors"] }));
  // More than one read looks at, many of them of the same moment, across a page's end.
  for (let index = 0; index < 230; index += 1) {
    await startedWork(t, kind, {
      at: LONG_AGO - Math.floor(index / 7),
      initiatedBy: `${ISSUER}|left-${index % 2}`,
      jobCardId,
      name: `left-${index}`,
    });
  }
  const rows = await everyPage(t, kind, 1);
  expect(new Set(rows.map(({ id }) => id)).size).toBe(rows.length);
  expect(rows).toHaveLength(1 + SHOWN_AS_LEFT.length + 230);
  const counts = await actor(t, "sales").query(api.crm.recovery.counts, { referenceNow: NOW });
  const counted = counts.find((count) => count.kind === kind);
  expect(counted).toMatchObject({ complete: false });
});

test("a line that a deleted colleague left goes once the work is done by somebody", async () => {
  const t = harness();
  const { jobCardId, viewerId } = await seedStarters(t);
  await t.run((ctx) => ctx.db.patch("staffUsers", viewerId, { roles: ["Admin"] }));
  const mine = {
    at: LATER,
    initiatedBy: startedByOf("own"),
    jobCardId,
    status: "completed",
  } as const;
  await startedWork(t, "imports", { ...mine, name: "deleted" });
  expect(await startersOf(t, await everyPage(t, "imports"))).toEqual(
    ["own", ...SHOWN_AS_LEFT.filter((starter) => starter !== "deleted")].sort()
  );
  await startedWork(t, "exports", { ...mine, name: "made-since" });
  expect(await startersOf(t, await everyPage(t, "exports"))).toEqual(["own"]);
});

interface ReadArgs {
  kind?: LeftKind;
  paginationOpts?: { cursor: string | null; numItems: number };
  referenceNow: number;
}
type Handler = (ctx: QueryCtx, args: ReadArgs) => Promise<object>;
/** The function itself, so that what it read can be asked in the same call. */
const handlerOf = (fn: typeof readCounts | typeof readList) =>
  fromAny<{ _handler: Handler }, object>(fn)._handler;

/** What one call may use, from Convex's own limits (docs/production/state/limits). */
const MOST = { bytesRead: 16 * 1024 * 1024, databaseQueries: 4096, documentsRead: 32_000 };

test("the numbers of every kind, and a page of each, stay well inside what one call may read", async () => {
  const t = harness();
  const { viewerId } = await seedStarters(t);
  await t.run((ctx) => ctx.db.patch("staffUsers", viewerId, { roles: ["Admin"] }));
  // More of everything than one read looks at: each piece of work on a trip of its own, with a long
  // history of the same sheet, and more starters than one read passes, most of them deleted.
  const long = "Made-up remark. ".repeat(60);
  for (let index = 0; index < 220; index += 1) {
    const jobCardId = await t.run((ctx) =>
      ctx.db.insert("jobCards", {
        clientName: `Synthetic ${index}`,
        confirmedPax: 1,
        createdAt: NOW,
        createdBy: "synthetic",
        destination: long,
        jobCode: `JC-${index}`,
        status: "Open",
        updatedAt: NOW,
      })
    );
    for (const kind of LEFT_KINDS) {
      const name = `many-${index}`;
      await startedWork(t, kind, { initiatedBy: startedByOf("own"), jobCardId, name });
      await startedWork(t, kind, { initiatedBy: `${ISSUER}|gone-${index}`, jobCardId, name });
    }
    await t.run(async (ctx) => {
      const eventId = await ctx.db.insert("notifications", {
        body: long,
        createdAt: LONG_AGO,
        recipientRole: "Admin",
        title: "Synthetic update",
      });
      await ctx.db.insert("notificationEmailEventSummaries", {
        eventId,
        exhausted: 1,
        queued: 0,
        retrying: 0,
        sending: 0,
        sent: 0,
        skipped: 0,
        total: 1,
        updatedAt: LONG_AGO,
      });
      await ctx.db.insert("notificationEmailOutbox", {
        attempts: 1,
        body: long,
        createdAt: LONG_AGO,
        eventId,
        failureCode: "provider_error",
        idempotencyKey: `crm-notification/${eventId}/synthetic`,
        nextAttemptAt: 0,
        status: "failed",
        title: "Synthetic update",
        updatedAt: LONG_AGO,
      });
    });
  }
  const used = async (read: (ctx: QueryCtx) => Promise<object>) =>
    await actor(t, "sales").run(async (ctx) => {
      await read(ctx);
      const { bytesRead, databaseQueries, documentsRead } = await ctx.meta.getTransactionMetrics();
      return {
        bytesRead: bytesRead.used,
        databaseQueries: databaseQueries.used,
        documentsRead: documentsRead.used,
      };
    });
  const reads = new Map([
    ["counts", await used((ctx) => handlerOf(readCounts)(ctx, { referenceNow: NOW }))],
  ]);
  for (const kind of LEFT_KINDS) {
    // The largest page of one's own, and the first look at what others left.
    for (const cursor of [null, "left::"]) {
      const args = { kind, paginationOpts: { cursor, numItems: 100 }, referenceNow: NOW };
      reads.set(`${kind} ${cursor ?? "own"}`, await used((ctx) => handlerOf(readList)(ctx, args)));
    }
  }
  const tooMuch = [...reads].filter(
    ([, use]) =>
      use.bytesRead > MOST.bytesRead / 4 ||
      use.databaseQueries > MOST.databaseQueries * 0.75 ||
      use.documentsRead > MOST.documentsRead / 4
  );
  expect(tooMuch).toEqual([]);
}, 120_000);
