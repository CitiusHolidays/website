import { convexTest } from "convex-test";
import { expect, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import type { Doc, Id } from "../convex/_generated/dataModel";
import type { OperationalControlKey } from "../convex/crm/lib/operationalControls";
import { mrzCheckDigit } from "../convex/crm/lib/passportNameExtraction";
import schema from "../convex/schema";
import { modules } from "../convex/test.setup";
import { createFakeGoogleDrive, passportBytes, stubServer } from "./fakeGoogleDrive";

/**
 * A trip with staff, a connected fake Google Drive and the switch on, for the trip passport tests.
 * Synthetic data only: made-up names, document numbers and dates; no real passport.
 */

const ISSUER = "https://trip-passports.test";
export const ACCOUNT = "crm-drive@citius.example";
export const SECRET = "synthetic-migration-secret";
export const NOW = Date.parse("2027-01-04T06:00:00.000Z");
const ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");

const STAFF = {
  accounts: ["Accounts"],
  admin: ["Admin"],
  operations: ["Operations"],
  "ops-head": ["Operations Head"],
  other: ["Operations"],
  ticketing: ["Ticketing"],
  tm: ["Tour Manager"],
} as const satisfies Record<string, Doc<"staffUsers">["roles"]>;
export type StaffKey = keyof typeof STAFF;
// SAFETY: `STAFF` is a literal object, so its keys are exactly the StaffKey ones.
const STAFF_KEYS = Object.keys(STAFF) as StaffKey[];

export interface MadeUpPassport {
  birth: string;
  expiry?: string;
  given: string;
  number: string;
  /** What the page prints above the lines, when it can be read. */
  printed?: { given: string; surname: string };
  sex?: "F" | "M";
  surname: string;
}

const pad = (value: string, length: number) => value.padEnd(length, "<").slice(0, length);
const yymmdd = (iso: string) => iso.slice(2).replaceAll("-", "");

/** The page as Drive's reader gives it, with every check digit right. */
export function passportPage(passport: MadeUpPassport) {
  const { birth, expiry = "2033-06-01", given, number, printed, sex = "F", surname } = passport;
  const checked = (text: string) => `${text}${mrzCheckDigit(text)}`;
  const numberPart = checked(pad(number, 9));
  const birthPart = checked(yymmdd(birth));
  const tail = `${checked(yymmdd(expiry))}${checked(pad("", 14))}`;
  return [
    "REPUBLIC OF INDIA",
    ...(printed ? ["Surname", printed.surname, "Given Name(s)", printed.given] : []),
    // Printed, so that a birth year which fits two centuries is settled.
    "Date of Birth",
    birth.split("-").reverse().join("/"),
    pad(`P<IND${surname.replaceAll(" ", "<")}<<${given.replaceAll(" ", "<")}`, 44),
    `${numberPart}IND${birthPart}${sex}${tail}${mrzCheckDigit(numberPart + birthPart + tail)}`,
  ].join("\n");
}

/** The same page with one digit of the number misread, so its check digit is wrong. */
export function smudgedPage(passport: MadeUpPassport) {
  const last = passport.number.slice(-1);
  const wrong = String((Number(last) + 1) % 10);
  return passportPage(passport).replace(passport.number, passport.number.slice(0, -1) + wrong);
}

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** A word nobody else in the list has, and that no other one is close to. */
function madeUpWord(index: number, start: string) {
  const code = [index % 26, Math.floor(index / 26) % 26, (index * 7) % 26];
  return start + code.map((at) => LETTERS[at].repeat(2)).join("O");
}

/** Traveller number `index`: a name, number and birth date of their own. */
export function person(index: number): MadeUpPassport {
  return {
    birth: `19${60 + (index % 39)}-${String(1 + (index % 12)).padStart(2, "0")}-15`,
    given: madeUpWord(index, "GI"),
    number: `Z${String(1_000_000 + index * 37)}`,
    sex: index % 2 === 0 ? "F" : "M",
    surname: madeUpWord(index, "SU"),
  };
}

export async function tripHarness(options: { drive?: "connected" | "off" } = {}) {
  vi.useFakeTimers({ now: NOW });
  vi.stubEnv("ENCRYPTION_KEY", ENCRYPTION_KEY);
  vi.stubEnv("GOOGLE_DRIVE_CLIENT_ID", "synthetic-client-id");
  vi.stubEnv("GOOGLE_DRIVE_CLIENT_SECRET", "synthetic-client-secret");
  vi.stubEnv("CONVEX_SITE_URL", "https://synthetic.convex.site");
  vi.stubEnv("SITE_URL", "https://crm.citius.test");
  vi.stubEnv("MIGRATION_SECRET", SECRET);
  stubServer(vi.stubEnv);
  const drive = createFakeGoogleDrive();
  vi.stubGlobal("fetch", drive.fetch);
  const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
  const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const t = convexTest({ modules, schema, transactionLimits: true });

  const setControl = (key: OperationalControlKey, state: "disabled" | "enabled") =>
    t.run(async (ctx) => {
      const row = await ctx.db
        .query("operationalControlStates")
        .withIndex("by_key", (q) => q.eq("key", key))
        .first();
      const fields = {
        key,
        reason: "Synthetic switch",
        revision: 1,
        state,
        updatedAt: NOW,
        updatedBy: "synthetic",
        updatedByName: "Synthetic",
      };
      if (row) {
        await ctx.db.replace("operationalControlStates", row._id, fields);
      } else {
        await ctx.db.insert("operationalControlStates", fields);
      }
    });

  const staffIds = await t.run(async (ctx) => {
    await ctx.db.insert("operationalControlPlaneState", {
      activatedAt: NOW,
      activatedBy: "synthetic",
      activatedByName: "Synthetic",
      key: "global",
      reason: "Synthetic activation",
      revision: 1,
    });
    // SAFETY: the loop assigns an id for every StaffKey before the record is read.
    const ids = {} as Record<StaffKey, Id<"staffUsers">>;
    for (const key of STAFF_KEYS) {
      // biome-ignore lint/performance/noAwaitInLoops: a handful of made-up staff, in order.
      await ctx.db.insert("authIdentityLinks", {
        canonicalAuthUserId: `${ISSUER}|${key}`,
        createdAt: NOW,
        legacyAuthUserId: key,
        status: "linked",
        updatedAt: NOW,
      });
      ids[key] = await ctx.db.insert("staffUsers", {
        active: true,
        authUserId: key,
        createdAt: NOW,
        email: `${key}@trip-passports.test`,
        emailNormalized: `${key}@trip-passports.test`,
        name: `Synthetic ${key}`,
        roles: [...STAFF[key]],
        updatedAt: NOW,
      });
    }
    return ids;
  });
  await setControl("files.trip_passports", "enabled");
  await setControl("notifications.crm_bell", "enabled");
  await setControl("email.crm_workflow", "enabled");
  await setControl("jobs.purge_passport_scans", "enabled");
  await setControl("jobs.maintain_google_drive", "enabled");

  const as = (key: StaffKey) =>
    t.withIdentity({
      email: `${key}@trip-passports.test`,
      issuer: ISSUER,
      subject: key,
      tokenIdentifier: `${ISSUER}|${key}`,
    });

  /** Runs everything that is scheduled, for as long as it schedules more. */
  const settle = async () => {
    await t.finishAllScheduledFunctions(vi.runAllTimers, 5000);
  };
  const connect = async (accountEmail = ACCOUNT) => {
    drive.state.accountEmail = accountEmail;
    const { authorizationUrl } = await as("admin").action(
      api.crm.googleDriveConnectionActions.startConnection,
      {}
    );
    const outcome = await t.action(internal.crm.googleDriveConnectionActions.completeConnection, {
      code: "good-code",
      state: new URL(authorizationUrl).searchParams.get("state") ?? "",
    });
    expect(outcome).toBe("connected");
  };
  if (options.drive !== "off") {
    await connect();
    await settle();
  }

  let cards = 0;
  const jobCard = async (fields: Partial<Doc<"jobCards">> = {}) => {
    cards += 1;
    const jobCardId = await t.run((ctx) =>
      ctx.db.insert("jobCards", {
        clientName: `Client ${cards}`,
        confirmedPax: 400,
        createdAt: Date.now(),
        createdBy: "synthetic-sales",
        destination: "Bali",
        jobCode: `JC-${String(cards).padStart(4, "0")}-ES`,
        operationsOwnerId: staffIds.operations,
        queryType: "MICE",
        status: "In Operations",
        travelEndDate: "2027-02-12",
        travelStartDate: "2027-02-01",
        updatedAt: Date.now(),
        ...fields,
      })
    );
    return jobCardId;
  };
  const traveller = (jobCardId: Id<"jobCards">, fields: Partial<Doc<"travellers">> = {}) =>
    t.run((ctx) =>
      ctx.db.insert("travellers", {
        callingStatus: "Pending",
        createdAt: Date.now(),
        createdBy: "synthetic-ops",
        foodPreference: "Jain",
        fullName: "Typed Person",
        guestType: "Employee",
        jobCardId,
        paymentType: "Company Paid",
        roomType: "Twin",
        ticketStatus: "Pending Issue",
        updatedAt: Date.now(),
        visaRequired: false,
        visaStatus: "Not Required",
        ...fields,
      })
    );

  /** The file as somebody sees it now, for a press on it. */
  const asSeen = async (fileId: string) => {
    const file = (await all("tripPassportFiles")).find(({ _id }) => _id === fileId);
    return { fileId, revision: file?.revision ?? 0 };
  };
  const markNotPassport = async (
    fileId: string,
    who: StaffKey = "operations"
  ): Promise<{ revision: number }> =>
    await as(who).mutation(api.crm.tripPassports.markNotPassport, await asSeen(fileId));
  const undo = async (
    fileId: string,
    who: StaffKey = "operations"
  ): Promise<{ travellerKept: boolean }> =>
    await as(who).mutation(api.crm.tripPassports.undo, await asSeen(fileId));

  let drops = 0;
  const startDrop = async (
    jobCardId: Id<"jobCards">,
    fileCount: number,
    more: { clientDropId?: string; travelBatchId?: string; who?: StaffKey } = {}
  ) => {
    drops += 1;
    const { who = "operations", ...rest } = more;
    const { dropId } = await as(who).mutation(api.crm.tripPassports.startDrop, {
      clientDropId: `drop-${drops}`,
      fileCount,
      jobCardId,
      ...rest,
    });
    return dropId;
  };
  const send = (
    dropId: Id<"tripPassportDrops">,
    bytes: Uint8Array<ArrayBuffer>,
    who: StaffKey = "operations"
  ) =>
    as(who).fetch("/portal/trip-passports", {
      body: bytes,
      headers: { "X-Drop-Id": dropId },
      method: "POST",
    });
  const endDrop = (dropId: Id<"tripPassportDrops">, who: StaffKey = "operations") =>
    as(who).mutation(api.crm.tripPassports.endDrop, { dropId });
  /** Drops these pages on a trip and lets everything run to its end. */
  const drop = async (
    jobCardId: Id<"jobCards">,
    pages: string[],
    more: Parameters<typeof startDrop>[2] = {}
  ) => {
    const dropId = await startDrop(jobCardId, pages.length, more);
    for (const page of pages) {
      // biome-ignore lint/performance/noAwaitInLoops: files arrive one after another here.
      const response = await send(dropId, passportBytes(page), more.who);
      expect(response.status).toBe(200);
    }
    await endDrop(dropId, more.who);
    await settle();
    return dropId;
  };

  const all = <Table extends "passportDetails" | "travellers" | "tripPassportFiles">(
    table: Table
  ) => t.run((ctx) => ctx.db.query(table).collect());
  const progress = (jobCardId: Id<"jobCards">, who: StaffKey = "operations") =>
    as(who).query(api.crm.tripPassports.getProgress, { jobCardId });
  const waiting = async (jobCardId: Id<"jobCards">, who: StaffKey = "operations") =>
    (await as(who).query(api.crm.tripPassports.listWaiting, { jobCardId })).passports;
  const bells = () =>
    t.run((ctx) =>
      ctx.db
        .query("notifications")
        .collect()
        .then((rows) => rows.filter((row) => row.title.includes("read")))
    );
  /** Every blob in storage, which must all be ciphertext. */
  const blobs = () =>
    t.run(async (ctx) => {
      const rows = await ctx.db.system.query("_storage").collect();
      return await Promise.all(
        rows.map(async ({ _id }) =>
          new TextDecoder().decode(await (await ctx.storage.get(_id))?.arrayBuffer())
        )
      );
    });
  /** Waits for a call that uses a timer of its own (the HEIC reader), a millisecond at a time. */
  const ticking = async <Result>(call: Promise<Result>) => {
    let isDone = false;
    const done = call.finally(() => {
      isDone = true;
    });
    // Handled here too, so a refusal while the clock ticks is the caller's to see.
    done.catch(() => undefined);
    while (!isDone) {
      // biome-ignore lint/performance/noAwaitInLoops: the clock ticks until the call is done.
      await vi.advanceTimersByTimeAsync(1);
    }
    return await done;
  };
  const sweep = async () => {
    await t.action(internal.crm.tripPassportActions.sweep, {});
    await settle();
  };

  return {
    all,
    as,
    bells,
    blobs,
    connect,
    drive,
    drop,
    endDrop,
    errors,
    jobCard,
    log,
    markNotPassport,
    progress,
    send,
    setControl,
    settle,
    staffIds,
    startDrop,
    sweep,
    t,
    ticking,
    traveller,
    undo,
    waiting,
  };
}

export type TripHarness = Awaited<ReturnType<typeof tripHarness>>;

export function endHarness() {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
}
