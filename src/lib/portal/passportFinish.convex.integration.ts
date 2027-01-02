import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../../../convex/_generated/api";
import type { Doc, Id } from "../../../convex/_generated/dataModel";
import type { PassportCheckStatus } from "../../../convex/crm/lib/passportCheckRules";
import { knownPassportFields, type PassportFields } from "../../../convex/crm/lib/passportFields";
import { ROLE_PERMISSIONS } from "../../../convex/crm/lib/rolePolicy";
import {
  addPerson,
  batch,
  NOW,
  type Staff,
  settle,
  staff,
  type TestDb,
  TODAY,
  testDb,
  trip,
} from "../../../convex/crm/operations.fixture";
import {
  forgetPassportCopies,
  passportDetailsOf,
  savePassportDetails,
  storedDetailsOf,
} from "../../../convex/crm/passportDetailsWrite";
import { decryptPassportDetails, encryptPassportFields } from "../../../convex/lib/encryption";
import { importSheetChoosing, takeSheet } from "../../../test-helpers/passengerImportSheets";
import {
  endHarness,
  type MadeUpPassport,
  passportPage,
  person,
  tripHarness,
} from "../../../test-helpers/tripPassportHarness";

// Finishing a passport from To do. Synthetic people, numbers and dates only.

// The trip runs from 5 to 12 January 2027.
const OLD = {
  dateOfBirth: "1980-05-04",
  expiryDate: "2027-04-01",
  issueDate: "2017-04-02",
  nationality: "IND",
  number: "Z1234567",
  placeOfBirth: "UTOPIA NAGAR",
  placeOfIssue: "SPECIMEN PUR",
  sex: "F",
} satisfies PassportFields;
const NEW = { expiryDate: "2036-12-01", issueDate: "2026-12-02", number: "Y7654321" };
// What must not stand where anybody reads it.
const IN_HISTORY = /\d{4}-\d{2}-\d{2}|Z1234567|4567|Meera/;
const IN_HISTORY_NEW = /\d{4}-\d{2}-\d{2}|[YZ]\d{7}|4321|Meera/;
const IN_ROW = /Y7654321|2026-12-02|1980-05-04/;
const IN_REFUSAL = /\d{4}-\d{2}|[YZ]\d{7}/i;
const IN_LOG = /Y7654321|Z1234567|2026-12-02|2036-12-01|2027-04-01|Meera/;
/** A refusal says why: it may not, or not for such a passport, or what to do instead. */
const SAYS_WHY = /FORBIDDEN|can be noted only|not one that|cannot be read/;
// SAFETY: `ROLE_PERMISSIONS` has one entry for each staff role.
const ALL_ROLES = Object.keys(ROLE_PERMISSIONS) as Doc<"staffUsers">["roles"];

describe("on a trip of the office", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout"] });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  /** Saves details the way every writer but the sheet import does. */
  const savePassport = (
    t: TestDb,
    travellerId: Id<"travellers">,
    fields: PassportFields,
    status?: Exclude<PassportCheckStatus, "pending">
  ) =>
    t.run(async (ctx) => {
      const existing = await passportDetailsOf(ctx, travellerId);
      const now = Date.now();
      await savePassportDetails(ctx, {
        check: status && { checkedAt: now, checkRevision: now + 1, checkStatus: status },
        createdBy: "synthetic",
        details: await storedDetailsOf(encryptPassportFields(fields), fields, "drive-file-old"),
        existing,
        now,
        travellerId,
        warnings: ["number_unconfirmed"],
      });
    });

  async function office(fields: PassportFields = OLD, tripFields: Partial<Doc<"jobCards">> = {}) {
    const t = testDb();
    const [head, colleague, jobCardId] = await Promise.all([
      staff(t, "Head", ["Operations Head"]),
      staff(t, "Colleague", ["Admin"]),
      trip(t, "JC-1", tripFields),
    ]);
    const meera = await addPerson(head, jobCardId, "Meera Rao");
    await savePassport(t, meera, fields);
    return { colleague, head, jobCardId, meera, t };
  }
  type Office = Awaited<ReturnType<typeof office>>;

  const groupOf = async ({ head, jobCardId }: Office) =>
    (await head.as.query(api.crm.tripSteps.getTrip, { jobCardId, today: TODAY }))?.[0];
  /** What To do, the trip's steps and the saved numbers say of passports that end. */
  async function ending(o: Office) {
    const group = await groupOf(o);
    const { items } = await o.head.as.query(api.crm.tripSteps.listToDo, { today: TODAY });
    const needs = (steps: readonly { needs: { code: string; count: number }[] }[] = []) =>
      steps.flatMap((step) => step.needs).find(({ code }) => code === "passports_expiring")
        ?.count ?? 0;
    const { matches } = await o.t.query(internal.crm.tripCounts.checkTrip, {
      jobCardId: o.jobCardId,
    });
    expect(matches).toBe(true);
    return {
      inSteps: needs(group?.steps),
      inToDo: needs(items),
      named: group?.passportsRunningOut.map(({ fullName }) => fullName),
      total: group?.passportsRunningOutTotal,
    };
  }
  const LISTED = { inSteps: 1, inToDo: 1, named: ["Meera Rao"], total: 1 };
  const GONE = { inSteps: 0, inToDo: 0, named: [], total: 0 };

  const look = ({ as }: Staff, travellerId: string) =>
    as.query(api.crm.passportCheck.getPassportChoices, { today: TODAY, travellerId });
  const revisionOf = async (o: Office) => (await look(o.head, o.meera))?.revision ?? -1;
  const tick = async (o: Office, who = o.head, revision?: number) =>
    await who.as.mutation(api.crm.passportCheck.noteVisaDeskCheck, {
      revision: revision ?? (await revisionOf(o)),
      travellerId: o.meera,
    });
  const stored = (o: Office) =>
    o.t.run(async (ctx) => {
      const [details, row] = await Promise.all([
        passportDetailsOf(ctx, o.meera),
        ctx.db.get("travellers", o.meera),
      ]);
      return {
        details,
        fields:
          details && knownPassportFields({ ...decryptPassportDetails(details.encryptedPayload) }),
        person: row,
      };
    });
  const saveDates = async (
    o: Office,
    dates: { expiryDate: string; issueDate: string },
    who = o.head
  ) =>
    await who.as.action(api.crm.passportCheckActions.savePassportDates, {
      ...dates,
      revision: await revisionOf(o),
      travellerId: o.meera,
    });
  const saveNew = async (o: Office, typed = NEW, who = o.head, revision?: number) =>
    await who.as.action(api.crm.passportCheckActions.saveNewPassport, {
      ...typed,
      revision: revision ?? (await revisionOf(o)),
      travellerId: o.meera,
    });
  const refusalOf = (work: Promise<object>) => work.then(String, String);
  /** The notes of the visa desk there are, of whatever passport and whether or not they count. */
  const notes = (o: Pick<Office, "t">) =>
    o.t.run((ctx) => ctx.db.query("passportVisaDeskChecks").collect());
  const history = (o: Office) => o.t.run((ctx) => ctx.db.query("activityLogs").collect());
  const LATER = { expiryDate: "2027-04-02", issueDate: OLD.issueDate };

  describe("the visa desk checked", () => {
    test("the passport leaves every list and count, and comes back when it is taken off", async () => {
      const o = await office();
      expect(await ending(o)).toEqual(LISTED);
      const before = await stored(o);
      const { at, changed } = await tick(o);
      expect(changed).toBe(true);
      expect(await ending(o)).toEqual(GONE);
      expect((await groupOf(o))?.passportsVisaDeskChecked).toEqual([o.meera]);
      const ticketing = await staff(o.t, "Ticketing", ["Head of Ticketing"]);
      const theirs = await groupOf({ ...o, head: ticketing });
      expect([theirs?.canReadPassports, theirs?.passportsVisaDeskChecked]).toEqual([false, []]);
      expect(await look(o.colleague, o.meera)).toMatchObject({
        canNote: false,
        canTakeOff: true,
        noted: { at, byName: "Head", day: TODAY },
      });
      // No visa, no check and no reminder moves with it: neither row knows of it.
      expect(await stored(o)).toEqual(before);
      await o.colleague.as.mutation(api.crm.passportCheck.removeVisaDeskCheck, {
        at,
        travellerId: o.meera,
      });
      expect(await ending(o)).toEqual(LISTED);
      expect((await look(o.head, o.meera))?.noted).toBeNull();
      expect(await stored(o)).toEqual(before);
      const said = (await history(o)).filter(({ action }) => action.startsWith("visa_desk"));
      expect(said.map(({ actorName, message }) => [actorName, message])).toEqual([
        ["Head", "Visa desk checked the passport"],
        ["Colleague", "Visa desk check taken off"],
      ]);
      expect(JSON.stringify(said)).not.toMatch(IN_HISTORY);
    });

    test.each([
      ["has ended", { expiryDate: "2026-12-30" }],
      ["ends before the trip is over", { expiryDate: "2027-01-11" }],
      ["looks wrong", { expiryDate: "1937-04-01" }],
      ["ends before it was issued", { issueDate: "2027-05-01" }],
      ["lasts long enough", { expiryDate: "2030-04-01" }],
    ])("a passport that %s is refused, and nothing is stored", async (_what, change) => {
      const o = await office({ ...OLD, ...change });
      const before = await stored(o);
      await expect(tick(o)).rejects.toThrow("This can be noted only for a passport that lasts");
      expect(await stored(o)).toEqual(before);
    });

    test("nor is somebody who does not travel, or a trip without dates", async () => {
      const o = await office();
      await o.t.run((ctx) => ctx.db.patch("travellers", o.meera, { cancellation: true }));
      await expect(tick(o)).rejects.toThrow("This can be noted only");
      await o.t.run(async (ctx) => {
        await ctx.db.patch("travellers", o.meera, { cancellation: false });
        await ctx.db.patch("jobCards", o.jobCardId, { travelEndDate: "", travelStartDate: "" });
      });
      await expect(tick(o)).rejects.toThrow("This can be noted only");
    });

    test("the group's own dates decide on a trip in series", async () => {
      const o = await office();
      const late = await batch(o.t, o.jobCardId, "B01", {
        travelEndDate: "2027-04-09",
        travelStartDate: "2027-04-02",
      });
      await o.t.run((ctx) => ctx.db.patch("travellers", o.meera, { travelBatchId: late }));
      await expect(tick(o)).rejects.toThrow("This can be noted only");
    });

    test("the trip moves past the passport: it is on the list again, and off it when it moves back", async () => {
      const o = await office();
      await tick(o);
      const move = (travelStartDate: string, travelEndDate: string) =>
        o.t.run((ctx) => ctx.db.patch("jobCards", o.jobCardId, { travelEndDate, travelStartDate }));
      await move("2027-03-28", "2027-04-04");
      const group = await groupOf(o);
      expect(group?.passportsRunningOut.map(({ state }) => state)).toEqual(["endsBeforeTripOver"]);
      expect(group?.passportsVisaDeskChecked).toEqual([]);
      expect(await ending(o)).toEqual(LISTED);
      await move("2027-01-05", "2027-04-01");
      expect((await ending(o)).named).toEqual([]);
    });

    test("fifty checked ones do not hide the one that is left", async () => {
      const o = await office({ ...OLD, expiryDate: "2027-04-20" });
      const others: Id<"travellers">[] = [];
      for (let index = 0; index < 52; index += 1) {
        // biome-ignore lint/performance/noAwaitInLoops: made-up people, one after another.
        const id = await addPerson(o.head, o.jobCardId, `Guest ${index}`);
        await savePassport(o.t, id, { ...OLD, number: `Z2${String(index).padStart(6, "0")}` });
        const revision = (await look(o.head, id))?.revision ?? 0;
        await o.head.as.mutation(api.crm.passportCheck.noteVisaDeskCheck, {
          revision,
          travellerId: id,
        });
        others.push(id);
      }
      expect(others).toHaveLength(52);
      expect(await ending(o)).toEqual(LISTED);
    });

    test("it names the passport that was read: one that changed meanwhile is not ticked", async () => {
      const o = await office();
      const read = await revisionOf(o);
      await saveDates(o, LATER, o.colleague);
      const before = await stored(o);
      await expect(tick(o, o.head, read)).rejects.toThrow("This passport changed meanwhile.");
      expect(await stored(o)).toEqual(before);
    });

    test("two at once: one note stands, and the second takes nobody's place", async () => {
      const o = await office();
      const revision = await revisionOf(o);
      const answers = await Promise.all([
        tick(o, o.head, revision),
        tick(o, o.colleague, revision),
      ]);
      expect(answers.map(({ changed }) => changed).sort()).toEqual([false, true]);
      expect(new Set(answers.map(({ at }) => at)).size).toBe(1);
      expect(
        (await history(o)).filter(({ action }) => action === "visa_desk_checked")
      ).toHaveLength(1);
    });

    test("a late undo does not take off what a colleague noted since", async () => {
      const o = await office();
      const first = await tick(o);
      const takeOff = (at: number, who = o.head) =>
        who.as.mutation(api.crm.passportCheck.removeVisaDeskCheck, { at, travellerId: o.meera });
      await takeOff(first.at, o.colleague);
      vi.setSystemTime(NOW + 60_000);
      await tick(o, o.colleague);
      expect(await takeOff(first.at)).toEqual({ changed: false });
      expect((await look(o.head, o.meera))?.noted?.byName).toBe("Colleague");
    });
  });

  describe("what ends the note", () => {
    const FIELD_CHANGES = {
      dateOfBirth: "1981-05-04",
      expiryDate: "2027-04-02",
      issueDate: "2017-04-03",
      nationality: "NPL",
      number: "Z1234568",
      placeOfBirth: "ELSEWHERE",
      placeOfIssue: "ELSEWHERE",
      sex: "M",
    } satisfies PassportFields;
    const STATUSES = [undefined, "verified", "correction_required"] as const;
    // SAFETY: a literal object, so its keys are exactly these fields.
    const NAMES = Object.keys(FIELD_CHANGES) as (keyof typeof FIELD_CHANGES)[];
    // Every set of changed fields, by every kind of decision: 256 of them.
    test("every write that changes the number or a date, and no other one", async () => {
      const o = await office();
      const wrong: string[] = [];
      for (let set = 0; set < 2 ** NAMES.length; set += 1) {
        const changed = NAMES.filter((_, index) => Math.floor(set / 2 ** index) % 2 === 1);
        const status = STATUSES[set % STATUSES.length];
        // biome-ignore lint/performance/noAwaitInLoops: one record, changed again and again.
        await savePassport(o.t, o.meera, OLD);
        await tick(o);
        await savePassport(
          o.t,
          o.meera,
          { ...OLD, ...Object.fromEntries(changed.map((name) => [name, FIELD_CHANGES[name]])) },
          status
        );
        const stays = !changed.some((name) => ["expiryDate", "issueDate", "number"].includes(name));
        const isNoted = Boolean((await look(o.head, o.meera))?.noted);
        if (isNoted !== stays || (await notes(o)).length !== Number(stays)) {
          wrong.push(`${changed.join("+")} ${status}`);
        }
      }
      expect(wrong).toEqual([]);
    }, 60_000);

    test("the two dates, also when the old ones are typed again", async () => {
      const o = await office();
      await tick(o);
      await saveDates(o, LATER);
      expect(await ending(o)).toEqual(LISTED);
      await saveDates(o, { expiryDate: OLD.expiryDate, issueDate: OLD.issueDate });
      expect(await ending(o)).toEqual(LISTED);
      expect((await look(o.head, o.meera))?.noted).toBeNull();
    });

    test("a new passport", async () => {
      const o = await office();
      await tick(o);
      await saveNew(o, { ...NEW, expiryDate: OLD.expiryDate });
      expect(await ending(o)).toEqual(LISTED);
    });

    test("the whole check: with the same details it stays, with another number it ends", async () => {
      const o = await office();
      await tick(o);
      const decide = async (fields: PassportFields) => {
        const opened = await o.head.as.mutation(api.crm.passportCheck.openPassportCheck, {
          travellerId: o.meera,
        });
        await o.head.as.action(api.crm.passportCheckActions.decidePassportCheck, {
          decision: "verified",
          fields,
          revision: opened.revision,
          shownName: {
            fullName: opened.fullName,
            givenNames: opened.givenNames,
            surname: opened.surname,
          },
          travellerId: o.meera,
        });
      };
      await decide(OLD);
      expect(await ending(o)).toEqual(GONE);
      expect((await stored(o)).details?.checkStatus).toBe("verified");
      await decide({ ...OLD, number: "Z7654321" });
      expect(await ending(o)).toEqual(LISTED);
    });

    test("not another name: the visa desk looked at the number and the dates", async () => {
      const o = await office();
      await tick(o);
      await o.head.as.mutation(api.crm.travellers.update, {
        fullName: "Meera Iyer",
        surname: "Iyer",
        travellerId: o.meera,
      });
      expect(await ending(o)).toEqual(GONE);
      expect((await look(o.head, o.meera))?.noted?.byName).toBe("Head");
    });

    test.each([
      ["says the same again", OLD.expiryDate, true],
      ["has another end", "2027-04-05", false],
    ])("a sheet that %s", async (_what, expiryDate, stays) => {
      const o = await office();
      await tick(o);
      await o.t.run((ctx) =>
        ctx.db.patch("travellers", o.meera, { givenName: "Meera", surname: "Rao" })
      );
      const { saved } = await importSheetChoosing(
        { jobCardId: o.jobCardId, ops: o.head.as },
        takeSheet,
        "passport",
        ["SURNAME", "GIVEN NAME", "Passport Number", "Date of Issue", "Date of Expiry"],
        ["Rao", "Meera", OLD.number, OLD.issueDate, expiryDate]
      );
      expect(saved).toHaveLength(1);
      expect((await stored(o)).fields?.expiryDate).toBe(expiryDate);
      expect(Boolean((await look(o.head, o.meera))?.noted)).toBe(stays);
      expect((await ending(o)).named).toEqual(stays ? [] : ["Meera Rao"]);
    });

    test("a deleted passport takes it along, and the same one typed again has none", async () => {
      const o = await office();
      await tick(o);
      await o.head.as.action(api.crm.passportActions.removePassport, { travellerId: o.meera });
      expect(await notes(o)).toEqual([]);
      await savePassport(o.t, o.meera, OLD);
      expect(await ending(o)).toEqual(LISTED);
    });

    test("details the version before replaced: the note does not count, with no recount", async () => {
      const o = await office();
      await tick(o);
      // That version moves the revision with every change, and knows nothing of notes.
      await o.t.run(async (ctx) => {
        const details = await passportDetailsOf(ctx, o.meera);
        if (details) {
          await ctx.db.patch("passportDetails", details._id, {
            checkRevision: Date.now() + 5,
            encryptedPayload: encryptPassportFields({ ...OLD, number: "Z9999999" }),
          });
        }
      });
      expect((await look(o.head, o.meera))?.noted).toBeNull();
      expect(await ending(o)).toEqual(LISTED);
      // It can be noted anew, and one note is all there is.
      expect((await tick(o)).changed).toBe(true);
      expect(await notes(o)).toHaveLength(1);
      expect(await ending(o)).toEqual(GONE);
    });

    test("whoever goes takes their note along: a guest, their passport, the Job Card, the keeping time", async () => {
      const gone = {
        "the guest": (o: Office) =>
          o.head.as.mutation(api.crm.travellers.remove, { travellerId: o.meera }),
        "the Job Card": async (o: Office) => {
          await o.colleague.as.mutation(api.crm.jobCards.remove, { jobCardId: o.jobCardId });
          await settle(o.t);
        },
        "the keeping time": (o: Office) => o.t.run((ctx) => forgetPassportCopies(ctx, o.meera)),
        "the passport": (o: Office) =>
          o.head.as.action(api.crm.passportActions.removePassport, { travellerId: o.meera }),
      };
      for (const [what, go] of Object.entries(gone)) {
        // biome-ignore lint/performance/noAwaitInLoops: each way on a trip of its own.
        const o = await office();
        await tick(o);
        await go(o);
        expect([what, await notes(o)]).toEqual([what, []]);
      }
    });

    test("on a trip in series a note moves the numbers of its own group alone", async () => {
      const o = await office();
      const [first, second] = [
        await batch(o.t, o.jobCardId, "B01", { travelStartDate: "2027-01-05" }),
        await batch(o.t, o.jobCardId, "B02", { travelStartDate: "2027-01-05" }),
      ];
      const ravi = await addPerson(o.head, o.jobCardId, "Ravi Shah", { travelBatchId: second });
      // The very same day, so a note that is taken for the other one shows.
      await savePassport(o.t, ravi, { ...OLD, number: "Y1111111" });
      await o.head.as.mutation(api.crm.travellers.update, {
        travelBatchId: first,
        travellerId: o.meera,
      });
      await tick(o);
      const groups = await o.head.as.query(api.crm.tripSteps.getTrip, {
        jobCardId: o.jobCardId,
        today: TODAY,
      });
      const totals = (groups ?? []).map((group) => [
        group.batchCode,
        group.passportsRunningOutTotal,
        group.passportsRunningOut.map(({ fullName }) => fullName),
      ]);
      expect(totals.sort()).toEqual([
        ["B01", 0, []],
        ["B02", 1, ["Ravi Shah"]],
      ]);
    });
  });

  describe("a new passport", () => {
    test("number and dates are saved together, and only what belonged to the old one goes", async () => {
      const o = await office();
      await savePassport(o.t, o.meera, OLD, "verified");
      const before = await stored(o);
      await saveNew(o);
      const after = await stored(o);
      const { placeOfIssue: _old, ...ofThePerson } = OLD;
      expect(after.fields).toEqual({ ...ofThePerson, ...NEW });
      expect(after.details).toMatchObject({ expiryDate: NEW.expiryDate, lastFour: "4321" });
      expect(after.details?.passportNumberHash).not.toBe(before.details?.passportNumberHash);
      for (const gone of ["checkedAt", "checkStatus", "checkWarnings", "driveFileId"] as const) {
        expect(after.details?.[gone]).toBeUndefined();
      }
      expect(after.person).toMatchObject({
        passportCheckStatus: "pending",
        passportExpiryDate: NEW.expiryDate,
        passportPictureMissing: true,
        passportStatus: "Received",
      });
      expect(await ending(o)).toEqual(GONE);
      const said = (await history(o)).filter(({ action }) => action === "passport_replaced");
      expect(said).toHaveLength(1);
      expect(JSON.stringify(said)).not.toMatch(IN_HISTORY_NEW);
      // Sealed: nothing but the day it ends stands in the clear.
      expect(JSON.stringify(after.details)).not.toMatch(IN_ROW);
    });

    test.each([
      [{ number: "" }, "Type the passport number."],
      [{ number: "TBA" }, "5 to 20 letters and digits"],
      [{ number: "APPLIED1" }, "not a note in its place"],
      [{ number: "Y 765 4321" }, "with no spaces"],
      [{ number: "z1234567" }, "This number is saved already."],
      [{ issueDate: "" }, "Type the issue date."],
      [{ expiryDate: "" }, "Type the expiry date."],
      [{ expiryDate: "2031-02-31" }, "not a real date"],
      [{ issueDate: "2027-02-01" }, "cannot be in the future"],
      [{ expiryDate: "2026-12-01" }, "must end after its issue date"],
      [{ issueDate: "1979-01-01" }, "after the date of birth"],
    ])(
      "%j is refused, both or nothing, and no value stands in the refusal",
      async (change, why) => {
        const o = await office();
        const { before, refusal } = await stored(o).then(async (held) => ({
          before: held,
          refusal: await refusalOf(saveNew(o, { ...NEW, ...change })),
        }));
        expect(refusal).toContain(why);
        expect(refusal).not.toMatch(IN_REFUSAL);
        expect(await stored(o)).toEqual(before);
      }
    );

    test("a number another guest of the trip has is answered with the name, not thrown", async () => {
      const o = await office();
      const ravi = await addPerson(o.head, o.jobCardId, "Ravi Shah");
      await savePassport(o.t, ravi, { ...OLD, number: "y765-4321" });
      const before = await stored(o);
      expect(await saveNew(o)).toEqual({ duplicateOf: "Ravi Shah" });
      expect(await stored(o)).toEqual(before);
    });

    test("a colleague in between: nothing is written, and the newer details stay", async () => {
      const o = await office();
      const read = await revisionOf(o);
      await saveDates(o, LATER, o.colleague);
      const before = await stored(o);
      await expect(saveNew(o, NEW, o.head, read)).rejects.toThrow(
        "This passport changed while you were checking it."
      );
      expect(await stored(o)).toEqual(before);
    });

    test("two at the same moment: one is saved whole, the other is told", async () => {
      const o = await office();
      const read = await revisionOf(o);
      const other = { expiryDate: "2035-01-01", issueDate: "2025-01-02", number: "X1111111" };
      const answers = await Promise.allSettled([
        saveNew(o, NEW, o.head, read),
        saveNew(o, other, o.colleague, read),
      ]);
      expect(answers.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
      const { fields } = await stored(o);
      expect([NEW, other]).toContainEqual({
        expiryDate: fields?.expiryDate,
        issueDate: fields?.issueDate,
        number: fields?.number,
      });
    });

    test("details that cannot be opened are refused with what to do", async () => {
      const o = await office();
      await o.t.run(async (ctx) => {
        const details = await passportDetailsOf(ctx, o.meera);
        if (details) {
          await ctx.db.patch("passportDetails", details._id, { encryptedPayload: "a:b:c" });
        }
      });
      await expect(saveNew(o)).rejects.toThrow("Open the whole passport check");
      await expect(tick(o)).rejects.toThrow("Open the whole passport check");
    });

    test("no number, date or name reaches a log, and no number a scheduled call", async () => {
      const logs = (["log", "error", "warn", "info"] as const).map((level) =>
        vi.spyOn(console, level).mockImplementation(() => undefined)
      );
      const o = await office();
      const read = await revisionOf(o);
      await tick(o);
      await saveNew(o);
      await saveNew(o, NEW, o.head, read).catch(() => undefined);
      const scheduled = await o.t.run((ctx) =>
        ctx.db.system.query("_scheduled_functions").collect()
      );
      const said = JSON.stringify([scheduled, logs.flatMap((spy) => spy.mock.calls)]);
      expect(said).not.toMatch(IN_LOG);
    });
  });

  const NOTHING_OFFERED = { canNote: false, canReplace: false, canTakeOff: false };
  /** A passport in every state it can be in, each of somebody else on one trip. */
  const STATES = {
    "a date of it is unreal": { fields: { ...OLD, expiryDate: "1937-04-01" } },
    "before the trip is over": { fields: { ...OLD, expiryDate: "2027-01-11" } },
    "cannot be read": { fields: OLD, isUnreadable: true },
    ended: { fields: { ...OLD, expiryDate: "2026-12-30" } },
    "ends soon": { fields: OLD },
    "ends soon, and noted": { fields: OLD, isNoted: true },
    "ends soon, of somebody who stays": { fields: OLD, row: { cancellation: true } },
    lasts: { fields: { ...OLD, expiryDate: "2030-04-01" } },
  } satisfies Record<
    string,
    {
      fields: PassportFields;
      isNoted?: boolean;
      isUnreadable?: boolean;
      row?: Partial<Doc<"travellers">>;
    }
  >;

  test.each(ALL_ROLES.flatMap((role) => [true, false].map((isOwner) => [role, isOwner] as const)))(
    "%s, owns the trip: %s: every button is offered exactly where the server accepts the press",
    async (role, isOwner) => {
      const o = await office();
      const who = await staff(o.t, "Somebody", [role]);
      await o.t.run((ctx) =>
        ctx.db.patch("jobCards", o.jobCardId, { operationsOwnerId: isOwner ? who.id : undefined })
      );
      const accepted = (work: Promise<object>) =>
        work.then(
          () => true,
          (error: Error) => {
            expect(error.message).toMatch(SAYS_WHY);
            return false;
          }
        );
      const [group] = await who.as
        .query(api.crm.tripSteps.getTrip, { jobCardId: o.jobCardId, today: TODAY })
        .then((groups) => groups ?? [])
        .catch(() => []);
      const answers: { name: string; offered: boolean[]; took: boolean[] }[] = [];
      for (const [name, state] of Object.entries(STATES)) {
        const { fields, isNoted, isUnreadable, row } = {
          isNoted: false,
          isUnreadable: false,
          row: {},
          ...state,
        };
        // biome-ignore lint/performance/noAwaitInLoops: one person after another on one trip.
        const id = await addPerson(o.head, o.jobCardId, `Guest ${name}`);
        const number = `Z2${String(answers.length).padStart(6, "0")}`;
        await savePassport(o.t, id, { ...fields, number });
        const press = {
          dates: (revision: number) =>
            who.as.action(api.crm.passportCheckActions.savePassportDates, {
              expiryDate: "2035-01-01",
              issueDate: "2025-01-02",
              revision,
              travellerId: id,
            }),
          note: (revision: number, by = who) =>
            by.as.mutation(api.crm.passportCheck.noteVisaDeskCheck, { revision, travellerId: id }),
          replace: (revision: number) =>
            who.as.action(api.crm.passportCheckActions.saveNewPassport, {
              ...NEW,
              number: `Y3${String(answers.length).padStart(6, "0")}`,
              revision,
              travellerId: id,
            }),
          takeOff: (at: number) =>
            who.as.mutation(api.crm.passportCheck.removeVisaDeskCheck, { at, travellerId: id }),
        };
        const revisionNow = async () => (await look(o.head, id))?.revision ?? -1;
        if (isNoted) {
          await press.note(await revisionNow(), o.head);
        }
        await o.t.run(async (ctx) => {
          await ctx.db.patch("travellers", id, row);
          const details = await passportDetailsOf(ctx, id);
          if (isUnreadable && details) {
            await ctx.db.patch("passportDetails", details._id, { encryptedPayload: "a:b:c" });
          }
        });
        const shown = await look(who, id);
        // Nobody sees the note who does not see passports.
        expect(shown !== null).toBe(group?.canReadPassports ?? false);
        const { canNote, canReplace, canTakeOff } = shown ?? NOTHING_OFFERED;
        const note = (await look(o.head, id))?.noted;
        const took = note ? await accepted(press.takeOff(note.at)) : false;
        if (took) {
          await press.note(await revisionNow(), o.head);
        }
        const noted = note ? false : await accepted(press.note(await revisionNow()));
        const replaced = await accepted(press.replace(await revisionNow()));
        answers.push({
          name,
          offered: [canNote, canTakeOff, canReplace],
          took: [noted, took, replaced],
        });
        if (name === "ends soon") {
          // Whoever may correct the dates may do each of these, and nobody else.
          expect([noted, replaced]).toEqual(
            new Array(2).fill(await accepted(press.dates(await revisionNow())))
          );
        }
      }
      expect(answers.map(({ name, offered }) => [name, offered])).toEqual(
        answers.map(({ name, took }) => [name, took])
      );
    }
  );

  test("over a colleague's new passport, which lasts, a person may still decide", async () => {
    const o = await office();
    await saveNew(o, { ...NEW, number: "X2222222" }, o.colleague);
    await expect(saveNew(o)).rejects.toThrow("Open the whole passport check");
    await o.head.as.action(api.crm.passportCheckActions.saveNewPassport, {
      ...NEW,
      overNewer: true,
      revision: await revisionOf(o),
      travellerId: o.meera,
    });
    expect((await stored(o)).fields?.number).toBe(NEW.number);
  });
});

describe("the trip's pictures", () => {
  afterEach(endHarness);
  const FIRST: MadeUpPassport = { ...person(1), expiry: "2027-06-01" };

  test("a passport taken from a picture ends the note, and so does taking it back", async () => {
    const h = await tripHarness();
    const jobCardId = await h.jobCard();
    await h.drop(jobCardId, [passportPage(FIRST)]);
    const [guest] = await h.all("travellers");
    const ops = h.as("operations");
    const look = () =>
      ops.query(api.crm.passportCheck.getPassportChoices, {
        today: "2027-01-04",
        travellerId: guest._id,
      });
    const tick = async () =>
      await ops.mutation(api.crm.passportCheck.noteVisaDeskCheck, {
        revision: (await look())?.revision ?? -1,
        travellerId: guest._id,
      });
    await tick();
    expect((await look())?.noted?.byName).toBe("Synthetic operations");
    // Their new passport, which waits because the number is another one.
    await h.drop(jobCardId, [passportPage({ ...FIRST, number: "Y5555555" })]);
    expect((await look())?.noted).not.toBeNull();
    const [waiting] = await h.waiting(jobCardId);
    const opened = await ops.mutation(api.crm.tripPassports.openWaiting, { fileId: waiting.id });
    await ops.action(api.crm.tripPassportActions.settlePassport, {
      fields: opened.fields,
      fileId: waiting.id,
      givenNames: opened.givenNames,
      replaceDiffering: true,
      revision: opened.revision,
      surname: opened.surname,
      target: { kind: "existing", travellerId: guest._id },
    });
    expect((await look())?.noted).toBeNull();
    expect(await h.t.run((ctx) => ctx.db.query("passportVisaDeskChecks").collect())).toEqual([]);
  });
});
