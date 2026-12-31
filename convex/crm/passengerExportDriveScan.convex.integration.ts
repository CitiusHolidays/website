import { afterEach, expect, test, vi } from "vitest";
import { createFakeGoogleDrive, stubServer } from "../../test-helpers/fakeGoogleDrive";
import {
  addGuests,
  exportSheet,
  type Harness,
  ISSUER,
  installExportEnvironment,
  NOW,
  setup,
} from "../../test-helpers/passengerExportHarness";
import { api, internal } from "../_generated/api";
import { mrzCheckDigit } from "./lib/passportNameExtraction";

installExportEnvironment();
afterEach(() => vi.unstubAllEnvs());

const FOLDER = "folderEXPORTEXPORTEX";
const withDigit = (text: string) => `${text}${mrzCheckDigit(text)}`;

/** The OCR text of the ICAO specimen's data page, with dates that suit the Job Card's trip. */
function specimenPage() {
  const number = withDigit("L898902C3");
  const birth = withDigit("740812");
  const expiry = withDigit("320415");
  const optional = withDigit("<".repeat(14));
  const composite = mrzCheckDigit(`${number}${birth}${expiry}${optional}`);
  return [
    ...["Passport No.", "L898902C3", "Surname", "ERIKSSON", "Given Name(s)", "ANNA MARIA"],
    ...["Sex", "F", "Date of Birth", "12/08/1974", "Place of Birth", "ZENITH"],
    ...["Place of Issue", "ZENITH CITY", "Date of Issue", "16/04/2022"],
    ...["Date of Expiry", "15/04/2032"],
    "P<UTOERIKSSON<<ANNA<MARIA".padEnd(44, "<"),
    `${number}UTO${birth}F${expiry}${optional}${composite}`,
  ].join("\n");
}

/** Reads the Job Card's Drive folder as staff do: connect, scan, wait for the reading. */
async function scanFolder(f: Harness) {
  const { authorizationUrl } = await f
    .actor("admin")
    .action(api.crm.googleDriveConnectionActions.startConnection, {});
  await f.t.action(internal.crm.googleDriveConnectionActions.completeConnection, {
    code: "good-code",
    state: new URL(authorizationUrl).searchParams.get("state") ?? "",
  });
  const { jobCardId } = f;
  const { runId } = await f.ops.mutation(api.crm.passportNameScans.startScan, {
    folder: FOLDER,
    jobCardId,
  });
  await f.t.finishAllScheduledFunctions(vi.runAllTimers);
  const latest = await f.ops.query(api.crm.passportNameScans.getLatestScan, { jobCardId });
  const [row] = latest?.results ?? [];
  if (!row) {
    throw new Error("The scan read no file.");
  }
  return { row, runId };
}

test("a passport read from Google Drive and verified leaves nobody on the exceptions sheet", async () => {
  vi.stubEnv("GOOGLE_DRIVE_CLIENT_ID", "synthetic-client-id");
  vi.stubEnv("GOOGLE_DRIVE_CLIENT_SECRET", "synthetic-client-secret");
  vi.stubEnv("CONVEX_SITE_URL", "https://synthetic.convex.site");
  stubServer(vi.stubEnv);
  vi.stubEnv("SITE_URL", "https://crm.citius.test");
  const f = await setup();
  await f.t.run((ctx) =>
    ctx.db.insert("staffUsers", {
      active: true,
      authUserId: `${ISSUER}|admin`,
      createdAt: NOW,
      email: "admin@export-sheets.test",
      emailNormalized: "admin@export-sheets.test",
      name: "Synthetic admin",
      roles: ["Admin"],
      updatedAt: NOW,
    })
  );
  const guests = await addGuests(f, { "ERIKSSON ANNA MARIA": {} });
  const travellerId = guests["ERIKSSON ANNA MARIA"];
  const drive = createFakeGoogleDrive();
  drive.addFolder(FOLDER);
  drive.addFile(FOLDER, {
    id: "file-anna",
    mimeType: "image/jpeg",
    name: "anna.jpg",
    ocrText: specimenPage(),
  });
  const readStorage = globalThis.fetch;
  vi.stubGlobal("fetch", drive.fetch);
  const { row, runId } = await scanFolder(f);
  vi.stubGlobal("fetch", readStorage);

  const { outcomes } = await f.ops.mutation(api.crm.passportNameScans.applyNames, {
    items: [
      {
        givenNames: row.givenNames ?? "",
        resultId: row.id,
        reviewRevision: row.reviewRevision,
        surname: row.surname ?? "",
        travellerId,
      },
    ],
    runId,
  });
  expect(outcomes[0]).toMatchObject({ details: "saved", outcome: "applied" });

  const problems = async () =>
    (await exportSheet(f, "exceptions")).rows.map((guest) => guest["What Needs Doing"]);
  const counts = () =>
    f.ops.action(api.crm.importActions.countPassengerExportPassports, {
      exportKind: "exceptions",
      jobCardId: f.jobCardId,
    });
  expect(await problems()).toEqual(["Details not checked"]);
  expect(await counts()).toMatchObject({ noPassport: 0, notChecked: 1, verified: 0 });

  const check = await f.ops.mutation(api.crm.passportCheck.openPassportCheck, { travellerId });
  expect(check).toMatchObject({ driveFileId: "file-anna", hasScan: false });
  await f.ops.action(api.crm.passportCheckActions.decidePassportCheck, {
    decision: "verified",
    fields: check.fields,
    revision: check.revision,
    shownName: {
      fullName: check.fullName,
      givenNames: check.givenNames,
      surname: check.surname,
    },
    travellerId,
  });

  const done = await exportSheet(f, "exceptions");
  expect(done.operation?.rowsProcessed).toBe(0);
  expect(done.rows.map((guest) => guest["Sl.no."])).toEqual([
    "No guest on this Job Card needs passport work.",
  ]);
  expect(await counts()).toMatchObject({ noPassport: 0, notChecked: 0, total: 1, verified: 1 });
});
