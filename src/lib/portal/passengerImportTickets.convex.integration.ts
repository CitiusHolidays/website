import { describe, expect, test } from "vitest";
import type { Doc } from "../../../convex/_generated/dataModel";
import {
  type Harness,
  installImportEncryptionKey,
  setup,
  travellersOf,
} from "../../../test-helpers/passengerImportHarness";
import { importSheet } from "../../../test-helpers/passengerImportSheets";

installImportEncryptionKey();

const HEADER = [
  "SURNAME",
  "Name As per Govt. ID Proof",
  "International fare",
  "International PNR",
  "VENDOR",
  "Domestic ticket",
  "Domestic PNR",
  "VENDOR",
];
const INTERNATIONAL = ["SHAH", "RAVI", "", "INT1", "Emirates", "", "", ""];
const BOTH_ON_ONE_PNR = ["SHAH", "RAVI", "", "INT1", "", "D-1", "INT1", ""];

const upload = (f: Harness, row: string[]) => importSheet(f, "passenger", HEADER, row);

const saved = (f: Harness) =>
  f.t.run(async (ctx) => {
    const [tickets, pnrs, travellers] = await Promise.all([
      ctx.db.query("tickets").collect(),
      ctx.db.query("pnrs").collect(),
      ctx.db.query("travellers").collect(),
    ]);
    return {
      pnrs: pnrs.map(({ issuedSeats, pnrCode, totalSeats }) => [pnrCode, issuedSeats, totalSeats]),
      tickets: tickets.map(({ ticketNumber, ticketStatus }) => [ticketNumber, ticketStatus]),
      travellerTicketStatus: travellers.at(-1)?.ticketStatus,
    };
  });

/** What staff do to the first ticket in the CRM; a status after Issued gives its seat back. */
const editTicket = (f: Harness, patch: Partial<Doc<"tickets">>) =>
  f.t.run(async (ctx) => {
    const ticket = await ctx.db.query("tickets").first();
    if (!ticket?.pnrId) {
      throw new Error("The sheet made no ticket on a PNR");
    }
    await ctx.db.patch("tickets", ticket._id, patch);
    if (patch.ticketStatus) {
      await ctx.db.patch("pnrs", ticket.pnrId, { issuedSeats: 0 });
      const { ticketStatus } = patch;
      await ctx.db.patch("travellers", ticket.travellerId ?? f.ids[0], { ticketStatus });
    }
  });

const raisePnrSeats = (f: Harness, pnrCode: string, totalSeats: number) =>
  f.t.run(async (ctx) => {
    const pnr = await ctx.db
      .query("pnrs")
      .withIndex("by_pnrCode", (q) => q.eq("pnrCode", pnrCode))
      .unique();
    if (!pnr) {
      throw new Error(`No PNR ${pnrCode}`);
    }
    await ctx.db.patch("pnrs", pnr._id, { totalSeats });
  });

describe("uploading a ticketing sheet again", () => {
  test("changes nothing when nobody edited anything", async () => {
    const f = await setup();
    await upload(f, INTERNATIONAL);
    const before = await saved(f);
    await upload(f, [...INTERNATIONAL.slice(0, 2), "50000", ...INTERNATIONAL.slice(3)]);

    expect(before).toEqual({
      pnrs: [["INT1", 1, 1]],
      tickets: [["", "Issued"]],
      travellerTicketStatus: "Issued",
    });
    expect(await saved(f)).toEqual(before);
  });

  test("recognises a ticket whose number staff typed in", async () => {
    const f = await setup();
    await upload(f, INTERNATIONAL);
    await editTicket(f, { cabinClass: "Business", ticketNumber: "176-1" });
    await upload(f, [...INTERNATIONAL.slice(0, 4), "Emirates Two", "", "", ""]);

    expect(await saved(f)).toMatchObject({
      pnrs: [["INT1", 1, 1]],
      tickets: [["176-1", "Issued"]],
    });
    expect(await f.t.run((ctx) => ctx.db.query("tickets").first())).toMatchObject({
      cabinClass: "Business",
    });
  });

  test.each(["Refund Pending", "Cancelled", "Refunded", "Reissue Required"] as const)(
    "leaves a ticket at %s",
    async (ticketStatus) => {
      const f = await setup();
      await upload(f, INTERNATIONAL);
      await editTicket(f, { ticketStatus });
      await upload(f, [...INTERNATIONAL.slice(0, 2), "50000", ...INTERNATIONAL.slice(3)]);

      expect(await saved(f)).toEqual({
        pnrs: [["INT1", 0, 1]],
        tickets: [["", ticketStatus]],
        travellerTicketStatus: ticketStatus,
      });
    }
  );

  test("issues a ticket that was pending and counts its seat", async () => {
    const f = await setup();
    await upload(f, INTERNATIONAL);
    await editTicket(f, { ticketStatus: "Pending Issue" });
    await upload(f, [...INTERNATIONAL.slice(0, 2), "50000", ...INTERNATIONAL.slice(3)]);

    expect(await saved(f)).toEqual({
      pnrs: [["INT1", 1, 1]],
      tickets: [["", "Issued"]],
      travellerTicketStatus: "Issued",
    });
  });

  test("makes one PNR of a code in both columns, and keeps its two tickets", async () => {
    const f = await setup();
    await upload(f, BOTH_ON_ONE_PNR);
    await editTicket(f, { ticketNumber: "176-1" });
    await upload(f, [...BOTH_ON_ONE_PNR.slice(0, 2), "50000", ...BOTH_ON_ONE_PNR.slice(3)]);

    expect(await saved(f)).toMatchObject({
      pnrs: [["INT1", 2, 2]],
      tickets: [
        ["176-1", "Issued"],
        ["D-1", "Issued"],
      ],
    });
  });

  test("fills in the number a later sheet gives, and takes another number for another ticket", async () => {
    const f = await setup();
    const domestic = (number: string) => ["SHAH", "RAVI", "", "", "", number, "DOM1", ""];
    await upload(f, domestic(""));
    await upload(f, domestic("D-1"));
    // The second ticket needs a seat on the existing PNR; staff raise Total Seats first.
    await raisePnrSeats(f, "DOM1", 2);
    await upload(f, domestic("D-2"));

    expect(await saved(f)).toMatchObject({
      pnrs: [["DOM1", 2, 2]],
      tickets: [
        ["D-1", "Issued"],
        ["D-2", "Issued"],
      ],
    });
  });

  test("refuses another issued ticket on a full existing PNR and leaves it unchanged", async () => {
    const f = await setup();
    await upload(f, ["SHAH", "RAVI", "", "", "", "D-1", "DOM1", ""]);
    const before = await saved(f);
    expect(before.pnrs).toEqual([["DOM1", 1, 1]]);

    const refused = await upload(f, ["KUMAR", "AMIT", "", "", "", "D-2", "DOM1", ""]);

    expect(refused.result).toMatchObject({ created: 0, failed: 1, updated: 0 });
    expect(refused.messages).toEqual([
      "PNR DOM1 has Total Seats set to 1, and every seat has an issued ticket. Raise its Total Seats first.",
    ]);
    expect(await saved(f)).toEqual(before);
    expect(await travellersOf(f)).toHaveLength(1);
  });

  test("keeps a guest's two PNRs apart when an exported sheet comes back", async () => {
    const f = await setup();
    const sheet = (international: string, number: string, domestic: string) =>
      ["SHAH", "RAVI", "", international, ""].concat(number, domestic, "");
    await upload(f, sheet("INT1", "D-1", "DOM1"));
    await upload(f, sheet("INT2", "D-2", "DOM2"));
    const before = await saved(f);
    expect(before.pnrs.map(([code]) => code).sort()).toEqual(["DOM1", "DOM2", "INT1", "INT2"]);

    // What the passenger export writes for a guest with two PNRs on each journey.
    await upload(f, sheet("INT1 / INT2", "D-1 / D-2", "DOM1 / DOM2"));
    expect(await saved(f)).toEqual(before);

    // One number for two PNRs does not say whose it is, and both tickets have theirs already.
    await upload(f, sheet("INT1 / INT2", "D-2", "DOM1 / DOM2"));
    expect(await saved(f)).toEqual(before);
  });

  test("reads two PNRs apart by slashes and ignores empty tokens", async () => {
    const f = await setup();
    await upload(f, ["SHAH", "RAVI", "", "INT1 /  / INT2", "", "", "DOM1 /  / DOM2", ""]);

    const after = await saved(f);
    expect(after.pnrs.map(([code]) => code).sort()).toEqual(["DOM1", "DOM2", "INT1", "INT2"]);
    expect(after.pnrs.every(([code]) => !String(code).includes("/"))).toBe(true);
  });

  test("two numbers on one PNR are two tickets, unless staff typed both on one", async () => {
    const f = await setup();
    const both = ["SHAH", "RAVI", "", "", "", "D-1 / D-2", "DOM1", ""];
    await upload(f, both);
    expect(await saved(f)).toMatchObject({
      pnrs: [["DOM1", 2, 2]],
      tickets: [
        ["D-1", "Issued"],
        ["D-2", "Issued"],
      ],
    });
    const typed = await setup();
    await upload(typed, ["SHAH", "RAVI", "", "", "", "", "DOM1", ""]);
    await editTicket(typed, { ticketNumber: "D-1 / D-2" });
    await upload(typed, both);
    expect((await saved(typed)).tickets).toEqual([["D-1 / D-2", "Issued"]]);
  });
});
