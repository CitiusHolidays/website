import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { act } from "react";
import { dialogIsIn, until } from "../../portalTestWaits";
import { findButton, installPortalDom } from "../officeCheckIn/officeCheckInTestHarness";

const dom = installPortalDom("https://citius.test/portal/passport");
const doNothing = () => undefined;
const JOB_CARDS = [
  { clientName: "First client", id: "jobCards_1", jobCode: "JC-1" },
  { clientName: "Second client", id: "jobCards_2", jobCode: "JC-2" },
];
const MIXED = {
  complete: true,
  correctionRequired: 3,
  expiredOrTooClose: 4,
  noPassport: 5,
  notChecked: 20,
  total: 40,
  verified: 12,
};
const FIRST_DAY = {
  ...MIXED,
  correctionRequired: 0,
  noPassport: 0,
  notChecked: 40,
  verified: 0,
};
const NOBODY = {
  complete: true,
  correctionRequired: 0,
  expiredOrTooClose: 0,
  noPassport: 0,
  notChecked: 0,
  total: 0,
  verified: 0,
};
const COMMAND = "3f0a4f0e-6f1c-4c5e-9f39-0b1c2d3e4f5a";
const lastRun = (over = {}) => ({
  commandId: COMMAND,
  exportKind: "passport",
  id: "passengerExportOperations_1",
  jobCardId: "jobCards_1",
  rowsProcessed: 40,
  stalled: false,
  status: "completed",
  verifiedPassportsOnly: true,
  ...over,
});

/** Every count the window asked for, each answered by hand so a test can pick the order. */
let asked = [];
let started = [];
let createRoot;
let PortalConfirmProvider;
let PortalToastProvider;
let PortalWorkspaceSpreadsheetModals;
let unmount;

beforeAll(async () => {
  mock.module("convex/react", () => ({
    useAction: (reference) => (args) =>
      new Promise((resolve, reject) => {
        asked.push({ args, name: getFunctionName(reference), reject, resolve });
      }),
    useMutation: () => doNothing,
    usePaginatedQuery: () => ({ loadMore: doNothing, results: [], status: "Exhausted" }),
    useQuery: doNothing,
  }));
  [
    { createRoot },
    { PortalConfirmProvider },
    { PortalToastProvider },
    { PortalWorkspaceSpreadsheetModals },
  ] = await Promise.all([
    import("react-dom/client"),
    import("../../PortalConfirmDialog"),
    import("../../PortalToast"),
    import("./PortalWorkspaceSpreadsheetModals"),
    import("./PassengerExportModal"),
  ]);
});
beforeEach(() => {
  asked = [];
  started = [];
});
afterEach(async () => {
  await unmount();
  document.body.replaceChildren();
});
afterAll(() => {
  mock.restore();
  dom.window.close();
});

const startExport = (args) => {
  started.push(args);
  return Promise.resolve({ operationId: "passengerExportOperations_1" });
};

/** Opens a window the way the workspace does; `showRuns` is the server's list changing under it. */
async function openWindow(modal = "passportExport", operations = []) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const showRuns = (runs) =>
    act(async () =>
      root.render(
        <PortalToastProvider>
          <PortalConfirmProvider>
            <PortalWorkspaceSpreadsheetModals
              workspace={{
                closeModal: doNothing,
                form: {},
                getPassengerExportDownload: doNothing,
                jobCards: JOB_CARDS,
                modal,
                passengerExportOperations: runs,
                startPassengerExport: startExport,
              }}
            />
          </PortalConfirmProvider>
        </PortalToastProvider>
      )
    );
  unmount = () => act(async () => root.unmount());
  await showRuns(operations);
  await until(dialogIsIn);
  return { showRuns };
}
const dialog = () => document.querySelector('[role="dialog"]');
const words = () => dialog().textContent;
const press = (name) => act(async () => findButton(dialog(), name).click());
const checkbox = () => dialog().querySelector('[role="checkbox"]');
const toggleChoice = () => act(async () => checkbox().click());
async function choose(code) {
  const select = dialog().querySelector('[role="combobox"]');
  await act(async () => {
    select.focus();
    select.dispatchEvent(
      new dom.window.KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown" })
    );
    await Promise.resolve();
  });
  const option = [...document.querySelectorAll('[role="option"]')].find((one) =>
    one.textContent.includes(code)
  );
  await act(async () => option.click());
  await until(() => select.textContent.includes(code));
}
const answer = (request, counts) => act(async () => request.resolve(counts));
const fail = (request) => act(async () => request.reject(new Error("PASSPORT Z0000000 broke")));
const figures = () =>
  Object.fromEntries(
    [...dialog().querySelectorAll("dl > div")].map((figure) => [
      figure.querySelector("dt").textContent,
      figure.querySelector("dd").textContent,
    ])
  );

describe("Verified passports only", () => {
  test("Is on by default and goes with the start", async () => {
    await openWindow();
    expect(checkbox().getAttribute("aria-checked")).toBe("true");
    expect(words()).not.toContain("Unverified passport details will be included");
    await choose("JC-1");
    await press("Generate Spreadsheet");
    expect(started).toEqual([
      {
        commandId: undefined,
        exportKind: "passport",
        jobCardId: "jobCards_1",
        verifiedPassportsOnly: true,
      },
    ]);
  });

  test("Off says that unverified details are included, for how many once that is known", async () => {
    await openWindow();
    await toggleChoice();
    expect(checkbox().getAttribute("aria-checked")).toBe("false");
    expect(words()).toContain("Unverified passport details will be included.");
    // The box itself leads a screen reader to the notice.
    const notice = document.getElementById(checkbox().getAttribute("aria-describedby"));
    expect(notice.textContent).toBe("Unverified passport details will be included.");
    await choose("JC-1");
    await answer(asked[0], MIXED);
    expect(notice.textContent).toBe("Unverified passport details will be included, for 23 guests.");
    await press("Generate Spreadsheet");
    expect(started[0].verifiedPassportsOnly).toBe(false);
  });

  test("Off, with everyone counted and verified, warns of nothing that isn't there", async () => {
    await openWindow("passportExport", [lastRun({ verifiedPassportsOnly: false })]);
    await toggleChoice();
    await choose("JC-1");
    await answer(asked[0], { ...NOBODY, noPassport: 2, total: 7, verified: 5 });
    expect(words()).toContain("Every passport on this Job Card is verified.");
    expect(words().toLowerCase()).not.toContain("unverified");

    // Neither has a Job Card with no passport at all.
    await choose("JC-2");
    await answer(asked[1], { ...NOBODY, noPassport: 3, total: 3 });
    expect(words()).toContain("There are no passport details on this Job Card yet.");
    expect(words().toLowerCase()).not.toContain("unverified");

    // A count that stopped early can't say so of the guests it did not reach.
    await choose("JC-1");
    await answer(asked[2], { ...NOBODY, complete: false, total: 5000, verified: 5000 });
    expect(words()).toContain("Unverified passport details will be included.");
  });

  test.each([
    ["passengerExport", "passenger"],
    ["travellerExport", "traveller"],
    ["roomingExport", "rooming"],
    ["visaExport", "visa"],
    ["insuranceExport", "insurance"],
  ])("%s offers the choice and counts by its own sheet's permission", async (modal, exportKind) => {
    await openWindow(modal);
    await choose("JC-2");
    expect(asked.map(({ args, name }) => [name, args])).toEqual([
      ["crm/importActions:countPassengerExportPassports", { exportKind, jobCardId: "jobCards_2" }],
    ]);
    await press("Generate Spreadsheet");
    expect(started).toEqual([
      { commandId: undefined, exportKind, jobCardId: "jobCards_2", verifiedPassportsOnly: true },
    ]);
  });

  test("The ready file says which choice it was made with, whatever the box says now", async () => {
    const { showRuns } = await openWindow("passportExport", [lastRun()]);
    await choose("JC-1");
    expect(words()).toContain("40 rows are ready to download.");
    expect(words()).toContain("This file has verified passport details only.");
    expect(words()).not.toContain("makes one with the choice above");
    await toggleChoice();
    expect(words()).toContain(
      "This file has verified passport details only. Generate New makes one with the choice above."
    );
    await showRuns([lastRun({ verifiedPassportsOnly: false })]);
    expect(words()).toContain("This file has every guest's passport details, verified or not.");
    await showRuns([lastRun({ rowsProcessed: 10, status: "running" })]);
    expect(words()).toContain("The file will have verified passport details only.");
    expect(findButton(dialog(), "Exporting…").disabled).toBe(true);
  });
});

describe("Counts before exporting", () => {
  test("Shows each figure once it arrives, and never a number before that", async () => {
    await openWindow();
    expect(words()).not.toContain("Passports on this Job Card");
    await choose("JC-1");
    expect(words()).toContain("Counting the passports…");
    expect(new Set(Object.values(figures()))).toEqual(new Set(["…"]));
    await answer(asked[0], MIXED);
    expect(figures()).toEqual({
      "Correction required": "3",
      "Expired or too close to travel": "4",
      Guests: "40",
      "No passport": "5",
      "Not checked": "20",
      Verified: "12",
    });
    expect(words()).toContain("28 guests are not verified and stay in, with blank passport cells.");
  });

  test("Before a group's first check, says that every passport cell will be blank", async () => {
    await openWindow();
    await choose("JC-1");
    expect(words()).not.toContain("every passport cell will be blank");
    await answer(asked[0], FIRST_DAY);
    expect(words()).toContain(
      "No passport on this Job Card is verified yet, so every passport cell will be blank."
    );
    expect(findButton(dialog(), "Generate Spreadsheet").disabled).toBe(false);
    await toggleChoice();
    expect(words()).not.toContain("every passport cell will be blank");
  });

  test("A failed count says so, shows no figure, hides the reason and can be tried again", async () => {
    await openWindow();
    await choose("JC-1");
    await fail(asked[0]);
    expect(words()).toContain(
      "The passport counts are unavailable. You can still generate the spreadsheet."
    );
    expect(figures()).toEqual({});
    expect(words()).not.toContain("Z0000000");
    expect(findButton(dialog(), "Generate Spreadsheet").disabled).toBe(false);
    findButton(dialog(), "Try again").focus();
    await press("Try again");
    expect(document.activeElement.textContent).toContain("Passports on this Job Card");
    expect(asked[1].args).toEqual({ exportKind: "passport", jobCardId: "jobCards_1" });
    await answer(asked[1], MIXED);
    expect(figures().Guests).toBe("40");
    expect(findButton(dialog(), "Try again")).toBeUndefined();
  });

  test("Counts that stop early say so and claim nothing of the other guests", async () => {
    await openWindow();
    await choose("JC-1");
    await answer(asked[0], { ...FIRST_DAY, complete: false, notChecked: 5000, total: 5000 });
    expect(figures()).toMatchObject({ "Guests counted": "5000" });
    expect(words()).toContain("Only the first 5000 guests were counted. The Job Card has more.");
    expect(words()).toContain("No passport counted so far is verified.");
    expect(words()).not.toContain("every passport cell will be blank");
  });

  test("Counts that stop early with mixed groups give a floor for the not-verified guests", async () => {
    await openWindow();
    await choose("JC-1");
    await answer(asked[0], {
      ...MIXED,
      complete: false,
      correctionRequired: 100,
      noPassport: 300,
      notChecked: 600,
      total: 5000,
      verified: 4000,
    });
    expect(figures()).toMatchObject({ "Guests counted": "5000", Verified: "4000" });
    expect(words()).toContain("Only the first 5000 guests were counted. The Job Card has more.");
    expect(words()).toContain(
      "At least 1000 guests counted so far are not verified and stay in, with blank passport cells."
    );
    expect(words()).not.toContain("1000 guests are not verified and stay in");
  });

  test("A count that stops early with one not verified guest keeps the singular", async () => {
    await openWindow();
    await choose("JC-1");
    await answer(asked[0], {
      ...NOBODY,
      complete: false,
      notChecked: 1,
      total: 5000,
      verified: 4999,
    });
    expect(words()).toContain(
      "At least 1 guest counted so far is not verified and stays in, with blank passport cells."
    );
  });

  test("Counts that stop early with every counted passport verified do not claim the whole Job Card", async () => {
    await openWindow();
    await choose("JC-1");
    await answer(asked[0], { ...NOBODY, complete: false, total: 5000, verified: 5000 });
    expect(words()).toContain("Only the first 5000 guests were counted. The Job Card has more.");
    expect(words()).toContain("Every passport counted so far is verified.");
    expect(words()).not.toContain("Every passport on this Job Card is verified.");
  });

  test("Exceptions sheet counts that stop early with mixed groups give a floor", async () => {
    await openWindow("passportExceptionsExport");
    await choose("JC-1");
    await answer(asked[0], {
      ...MIXED,
      complete: false,
      correctionRequired: 100,
      noPassport: 300,
      notChecked: 600,
      total: 5000,
      verified: 4000,
    });
    expect(words()).toContain(
      "The sheet will list at least 1000 guests counted so far who are not verified, and any verified passport with another problem."
    );
    expect(words()).not.toContain("The sheet will list the 1000 guests not verified");
  });

  test("Exceptions sheet counts that stop early with one not verified guest keep the singular", async () => {
    await openWindow("passportExceptionsExport");
    await choose("JC-1");
    await answer(asked[0], {
      ...NOBODY,
      complete: false,
      notChecked: 1,
      total: 5000,
      verified: 4999,
    });
    expect(words()).toContain(
      "The sheet will list at least 1 guest counted so far who is not verified, and any verified passport with another problem."
    );
  });

  test("Exceptions sheet counts that stop early with every counted passport verified allow for uncounted guests", async () => {
    await openWindow("passportExceptionsExport");
    await choose("JC-1");
    await answer(asked[0], { ...NOBODY, complete: false, total: 5000, verified: 5000 });
    expect(words()).toContain(
      "The sheet will list any verified passport counted so far that still has a problem, and any guest not counted yet who needs work."
    );
    expect(words()).not.toContain(
      "The sheet will list any verified passport that still has a problem."
    );
  });

  test("A Job Card without guests shows no choice line about a guest", async () => {
    await openWindow();
    await choose("JC-1");
    await answer(asked[0], NOBODY);
    expect(words()).toContain("This Job Card has no guests, so the spreadsheet will list nobody.");
    expect(words()).toContain("There are no guests to list.");
    expect(words()).not.toContain("A guest whose passport is not verified stays in");
  });

  test("A Job Card without guests shows no exceptions list line", async () => {
    await openWindow("passportExceptionsExport");
    await choose("JC-1");
    await answer(asked[0], NOBODY);
    expect(words()).toContain("This Job Card has no guests, so the spreadsheet will list nobody.");
    expect(words()).toContain("There are no guests to list.");
    expect(words()).not.toContain("The sheet lists only guests whose passport still needs work");
  });

  test("A count that stops before reaching any guest claims no guest or list", async () => {
    await openWindow();
    await choose("JC-1");
    await answer(asked[0], { ...NOBODY, complete: false, total: 0 });
    expect(words()).toContain("Only the first 0 guests were counted. The Job Card has more.");
    expect(words()).toContain("No guests counted so far.");
    expect(words()).not.toContain("A guest whose passport is not verified stays in");
  });

  test("An exceptions count that stops before reaching any guest claims no list", async () => {
    await openWindow("passportExceptionsExport");
    await choose("JC-1");
    await answer(asked[0], { ...NOBODY, complete: false, total: 0 });
    expect(words()).toContain("Only the first 0 guests were counted. The Job Card has more.");
    expect(words()).toContain("No guests counted so far.");
    expect(words()).not.toContain("The sheet lists only guests whose passport still needs work");
  });

  test("A Job Card without guests says so in place of a row of zeros", async () => {
    await openWindow();
    await choose("JC-1");
    await answer(asked[0], NOBODY);
    expect(words()).toContain("This Job Card has no guests, so the spreadsheet will list nobody.");
    expect(figures()).toEqual({});
  });

  test("A slow answer for the Job Card chosen before is dropped", async () => {
    await openWindow();
    await choose("JC-1");
    await choose("JC-2");
    await answer(asked[1], MIXED);
    await answer(asked[0], FIRST_DAY);
    expect(figures().Verified).toBe("12");
    await choose("JC-1");
    await fail(asked[2]);
    await choose("JC-2");
    expect(words()).toContain("Counting the passports…");
  });
});

describe("Retry", () => {
  const failed = lastRun({ status: "failed", verifiedPassportsOnly: false });

  test.each([
    ["failed", { status: "failed" }],
    ["stalled", { stalled: true, status: "running" }],
  ])(
    "A %s run is retried under its own command while the choice is the same",
    async (_name, state) => {
      await openWindow("passportExport", [lastRun(state)]);
      await choose("JC-1");
      await press("Retry Export");
      expect(started[0]).toMatchObject({ commandId: COMMAND, verifiedPassportsOnly: true });
    }
  );

  test("The other choice starts a new run, and says so, instead of being refused", async () => {
    await openWindow("passportExport", [failed]);
    await choose("JC-1");
    expect(findButton(dialog(), "Retry Export")).toBeUndefined();
    expect(words()).toContain(
      "It was for every guest's passport details, verified or not. Generate Spreadsheet starts a new one with the choice above."
    );
    await press("Generate Spreadsheet");
    expect(started[0]).toMatchObject({ commandId: undefined, verifiedPassportsOnly: true });
    await toggleChoice();
    await press("Retry Export");
    expect(started[1]).toMatchObject({ commandId: COMMAND, verifiedPassportsOnly: false });
  });
});

describe("The exceptions sheet", () => {
  const listed = (over) =>
    lastRun({ exportKind: "exceptions", verifiedPassportsOnly: false, ...over });

  test("Has no choice, sends none, and says whom it will list", async () => {
    await openWindow("passportExceptionsExport");
    expect(words()).toContain("Export Passport Exceptions");
    expect(checkbox()).toBeNull();
    expect(words()).toContain("The sheet lists only guests whose passport still needs work");
    await choose("JC-1");
    await answer(asked[0], MIXED);
    expect(words()).toContain("The sheet will list the 28 guests not verified");
    await press("Generate Spreadsheet");
    expect(started).toEqual([
      {
        commandId: undefined,
        exportKind: "exceptions",
        jobCardId: "jobCards_1",
        verifiedPassportsOnly: undefined,
      },
    ]);
  });

  test("Counts guests, not rows, and says when nobody needs work", async () => {
    const { showRuns } = await openWindow("passportExceptionsExport", [
      listed({ rowsProcessed: 1 }),
    ]);
    await choose("JC-1");
    expect(words()).toContain("1 guest needs passport work. The sheet is ready to download.");
    expect(words()).not.toContain("passport details");
    await showRuns([listed({ rowsProcessed: 0 })]);
    expect(words()).toContain("Nobody on this Job Card needs passport work. The sheet says so.");
    await showRuns([listed({ status: "failed" })]);
    await press("Retry Export");
    expect(started[0].commandId).toBe(COMMAND);
  });
});
