import { describe, expect, test } from "vitest";
import type { Doc, Id } from "../../../convex/_generated/dataModel";
import {
  type Harness,
  installImportEncryptionKey,
  KNOWN_NUMBER,
  setup,
  travellersOf,
} from "../../../test-helpers/passengerImportHarness";
import {
  importSheet,
  importSheetChoosing,
  takeSheet,
} from "../../../test-helpers/passengerImportSheets";

installImportEncryptionKey();

const RAVI = { fullName: "RAVI SHAH", givenName: "RAVI", number: KNOWN_NUMBER, surname: "SHAH" };

/** Everything staff can have set on a guest that some sheet has a column for. */
const SET_BY_STAFF = {
  biometricAppointmentDate: "2027-01-10",
  contactNo: "9800000001",
  domesticTravelRequired: true,
  foodPreference: "Jain",
  gender: "Male",
  guestType: "VIP",
  hotelAllocation: "Single",
  passportStatus: "Received",
  paymentType: "Self Paid",
  roomType: "Single",
  sourceDealerCode: "D-1",
  sourceDealerName: "Synthetic Dealer",
  sourceDescription: "East",
  sourceGroup: "G1",
  sourceRsoName: "Synthetic RSO",
  sourceSoName: "Synthetic SO",
  specialRequests: "Wheelchair",
  travelHub: "Kolkata",
  visaRequired: true,
  visaStatus: "Documents Verified",
} satisfies Partial<Doc<"travellers">>;

async function guestSetByStaff() {
  const f = await setup(RAVI);
  const [id] = f.ids;
  await f.t.run(async (ctx) => {
    await ctx.db.patch("travellers", id, SET_BY_STAFF);
    await ctx.db.insert("visaRecords", {
      appointmentDate: "2027-01-10",
      createdAt: 1,
      jobCardId: f.jobCardId,
      notes: "Synthetic note",
      status: "Documents Verified",
      travellerId: id,
      updatedAt: 1,
      updatedBy: "synthetic-ops",
    });
  });
  return { f, id };
}

const guestAndVisa = (f: Harness, id: Id<"travellers">) =>
  f.t.run(async (ctx) => ({
    guest: await ctx.db.get("travellers", id),
    visa: await ctx.db
      .query("visaRecords")
      .withIndex("by_travellerId", (q) => q.eq("travellerId", id))
      .unique(),
  }));

const PASSENGER = ["WILLING TO GO", "Name As per Govt. ID Proof", "Passport no"];
const FAMILY = ["SURNAME", "GIVEN NAME", "Passport Number"];
const BLANKS = {
  passenger: [
    "Gender",
    "Contact No.",
    "Meal Preference",
    "REMARKS",
    "Code",
    "Name",
    "Description",
    "GROUP",
    "RSO Name",
    "SO Name",
    "Boarding Airport",
  ],
  passport: ["Gender", "Contact Number"],
  rooming: ["Gender", "Contact Number", "ROOMING Category", "REMARKS"],
  traveller: ["Gender", "Contact Number", "Meal", "ROOMING Category", "REMARKS", "Payment Type"],
  visa: ["Gender", "Contact Number", "Status Of Visa", "Date of Appointment", "Payment Type"],
};

describe("a sheet that leaves something out", () => {
  const KINDS = ["passenger", "traveller", "rooming", "passport", "visa"] as const;
  test.each(
    KINDS.flatMap((kind) => [
      { blanks: [], how: "without the columns", kind },
      { blanks: BLANKS[kind], how: "with blank cells", kind },
    ])
  )("keeps what is saved: $kind sheet $how", async ({ blanks, kind }) => {
    const { f, id } = await guestSetByStaff();
    const [header, cells] =
      kind === "passenger"
        ? [PASSENGER, ["CONFIRMED", "RAVI SHAH", KNOWN_NUMBER]]
        : [FAMILY, ["SHAH", "RAVI", KNOWN_NUMBER]];

    const { saved } = await importSheet(
      f,
      kind,
      [...header, ...blanks],
      [...cells, ...blanks.map(() => "")]
    );

    expect(saved).toEqual(["updated"]);
    expect(await guestAndVisa(f, id)).toMatchObject({
      guest: SET_BY_STAFF,
      visa: {
        appointmentDate: "2027-01-10",
        notes: "Synthetic note",
        status: "Documents Verified",
      },
    });
  });

  test("still updates what the sheet says when the person uploading takes it", async () => {
    const { f, id } = await guestSetByStaff();

    await importSheetChoosing(
      f,
      takeSheet,
      "traveller",
      [...FAMILY, "Contact Number", "Meal", "ROOMING Category", "Payment Type"],
      ["SHAH", "RAVI", KNOWN_NUMBER, "9800000002", "Veg", "Twin", "Company Paid"]
    );
    await importSheetChoosing(
      f,
      takeSheet,
      "visa",
      [...FAMILY, "Status Of Visa"],
      ["SHAH", "RAVI", KNOWN_NUMBER, "Not Required"]
    );

    expect(await guestAndVisa(f, id)).toMatchObject({
      guest: {
        contactNo: "9800000002",
        foodPreference: "Veg",
        paymentType: "Company Paid",
        roomType: "Twin",
        visaRequired: false,
        visaStatus: "Not Required",
      },
      visa: { status: "Not Required" },
    });
  });

  test("gives a new guest the usual values", async () => {
    const f = await setup();

    await importSheet(f, "rooming", FAMILY, ["SHAH", "RAVI", ""]);
    await importSheet(f, "passenger", PASSENGER, ["CONFIRMED", "ASHA RAO", ""]);

    const usual = {
      foodPreference: "Veg",
      guestType: "Client",
      passportStatus: "Pending",
      paymentType: "Company Paid",
      roomType: "Twin",
      visaRequired: true,
      visaStatus: "Not Started",
    };
    expect(await travellersOf(f)).toMatchObject([
      { ...usual, fullName: "SHAH RAVI", hotelAllocation: "Twin" },
      { ...usual, fullName: "ASHA RAO", hotelAllocation: "" },
    ]);
  });

  test("records no passport as received from a birth date alone", async () => {
    const f = await setup();
    const header = ["SURNAME", "GIVEN NAME", "Date of Birth"];

    await importSheet(f, "passport", header, ["SHAH", "RAVI", "12-Jun-1967"]);

    expect(await travellersOf(f)).toMatchObject([{ passportStatus: "Pending" }]);
  });
});
