import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { act } from "react";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { aMoment, dialogIsGone, dialogIsIn, questionIsIn, until } from "../../portalTestWaits";
import { findButton, installPortalDom, typeInto } from "../officeCheckIn/officeCheckInTestHarness";

// The specimen passport of the ICAO standard. No real traveller is in these tests.
const dom = installPortalDom("https://citius.test/portal/passport");
const OPEN = "crm/passportCheck:openPassportCheck";
const DECIDE = "crm/passportCheckActions:decidePassportCheck";
const STALE =
  "This passport changed while you were checking it. Open it again and check the new details.";

const NAME_CHANGED =
  "The traveller's name changed while you were checking this passport. Open it again and check the name and the details.";
/** The name as the window shows it, which goes with the decision. */
const SHOWN_NAME = {
  fullName: "Anna Maria Eriksson",
  givenNames: "Anna Maria",
  surname: "Eriksson",
};

const FIELDS = {
  dateOfBirth: "1974-08-12",
  expiryDate: "2034-04-15",
  issueDate: "2024-04-16",
  nationality: "UTOPIAN",
  number: "L898902C3",
  placeOfBirth: "ZENITH",
  placeOfIssue: "NORTHPORT",
  sex: "F",
};
const DETAILS = {
  canDecide: true,
  checkedAt: null,
  checkedByName: "",
  detailsUnreadable: false,
  driveFileId: null,
  duplicateTraveller: null,
  fields: FIELDS,
  hasScan: true,
  reason: null,
  revision: 7,
  status: "pending",
  travellerId: "t-1",
  warnings: [],
  ...SHOWN_NAME,
};
const row = (id, fullName, more = {}) => ({
  clientName: "Utopia Tours",
  fullName,
  hasPassportScan: true,
  id,
  jobCode: "JC-1",
  passportCheckStatus: "pending",
  passportStatus: "Received",
  ...more,
});
const ROWS = [
  row("t-0", "Zero Eriksson"),
  row("t-1", "Anna Maria Eriksson"),
  row("t-2", "Bo Eriksson"),
  row("t-3", "Cy Eriksson", { passportCheckStatus: "verified" }),
  row("t-4", "Di Eriksson", {
    hasPassportScan: false,
    passportCheckStatus: "none",
    passportStatus: "Pending",
  }),
];

/** What the server is asked, and what it answers. An answer can be a value, an error or a function. */
const server = { answers: {}, calls: [], fetched: [] };
const calls = (name) => server.calls.filter((call) => call.name === name).map(({ args }) => args);
/** The addresses made for a scan in memory, and the ones let go again. */
const addresses = { freed: [], made: [] };
const logged = [];

let createRoot;
let modules;
let unmount;
const realFetch = globalThis.fetch;
const realConsole = { error: console.error, log: console.log, warn: console.warn };

const send = (reference) => async (args) => {
  const name = getFunctionName(reference);
  server.calls.push({ args, name });
  const answer = server.answers[name];
  const value = answer instanceof Function ? await answer(args) : answer;
  if (value instanceof Error) {
    throw value;
  }
  return value;
};
mock.module("convex/react", () => ({ useAction: send, useMutation: send }));
mock.module("next/dynamic", () => ({
  default: () => (props) => {
    const { fileName, kind, objectUrl, onController, onError } = props;
    const show = () =>
      onController({ fitPage: () => undefined, zoomIn: () => undefined, zoomOut: () => undefined });
    return (
      <div data-kind={kind} data-testid="viewer" data-url={objectUrl}>
        {fileName}
        <button onClick={show} type="button">
          viewer ready
        </button>
        <button onClick={() => onError("raw text")} type="button">
          viewer fails
        </button>
      </div>
    );
  },
}));

const file = () =>
  new Response(new Uint8Array([1, 2, 3]), {
    headers: { "Content-Disposition": 'inline; filename="scan.jpg"', "Content-Type": "image/jpeg" },
  });

beforeAll(async () => {
  URL.createObjectURL = () => {
    addresses.made.push(`blob:scan-${addresses.made.length + 1}`);
    return addresses.made.at(-1);
  };
  URL.revokeObjectURL = (url) => addresses.freed.push(url);
  const loaded = await Promise.all([
    import("react-dom/client"),
    import("motion/react"),
    import("@/components/portal/PortalConfirmDialog"),
    import("@/components/portal/PortalToast"),
    import("./PassportDocumentsView"),
  ]);
  [{ createRoot }] = loaded;
  modules = Object.assign({}, ...loaded.slice(1));
});
beforeEach(() => {
  server.answers = { [DECIDE]: { revision: 8, status: "verified" }, [OPEN]: DETAILS };
  server.calls = [];
  server.fetched = [];
  addresses.freed = [];
  addresses.made = [];
  logged.length = 0;
  globalThis.fetch = (url) => {
    server.fetched.push(String(url));
    return Promise.resolve(file());
  };
  for (const level of Object.keys(realConsole)) {
    console[level] = (...words) => {
      logged.push(words.map(String).join(" "));
    };
  }
});
afterEach(async () => {
  await unmount?.();
  unmount = undefined;
  Object.assign(console, realConsole);
  document.body.replaceChildren();
});
afterAll(() => {
  globalThis.fetch = realFetch;
  mock.restore();
  dom.window.close();
});

const nothing = async () => undefined;
async function openList(props = {}) {
  const {
    domAnimation,
    LazyMotion,
    PassportDocumentsView,
    PortalConfirmProvider,
    PortalToastProvider,
  } = modules;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const permissions = [P.VIEW_VISA, P.MANAGE_VISA];
  const show = (more) =>
    act(async () =>
      root.render(
        <LazyMotion features={domAnimation}>
          <PortalToastProvider>
            <PortalConfirmProvider>
              <PassportDocumentsView
                canViewPassportScans
                deleteItem={nothing}
                deleteSelected={nothing}
                encryptAndStorePassport={nothing}
                generateUploadUrl={nothing}
                getPassportDocument={nothing}
                has={(permission) => permissions.includes(permission)}
                removeManyTravellers={nothing}
                removePassport={nothing}
                removeTraveller={nothing}
                travellers={ROWS}
                {...props}
                {...more}
              />
            </PortalConfirmProvider>
          </PortalToastProvider>
        </LazyMotion>
      )
    );
  await show();
  unmount = () => act(async () => root.unmount());
  return { container, show };
}

const dialog = () => document.querySelector('[role="dialog"]');
const text = () => dialog()?.textContent ?? "";
const field = (label) => {
  const labels = [...dialog().querySelectorAll("label")];
  const found = labels.find(
    (one) => one.textContent.replace(" *", "").replace(" required", "") === label
  );
  return found && document.getElementById(found.htmlFor);
};
/** The lines under a field, which a screen reader reads with it. */
const linesOf = (control) =>
  (control.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" ");
const press = (name) => act(async () => findButton(dialog(), name).click());
const type = (label, value) => act(async () => typeInto(dom, field(label), value));
const key = (init, target = document.activeElement) =>
  act(async () => {
    target.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })
    );
    await new Promise((resolve) => setTimeout(resolve, 5));
  });

const menuOf = (container, name) =>
  container.querySelector(`tbody button[aria-label="More actions for ${name}"]`);
async function openMenu(container, name) {
  await act(() => {
    menuOf(container, name).focus();
    menuOf(container, name).dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown" })
    );
  });
  await until(() => document.querySelector('[role="menuitem"]'));
  return [...document.querySelectorAll('[role="menuitem"]')];
}
/** Opens a traveller's check from the row, as a person does. */
async function check(name = "Anna Maria Eriksson") {
  const page = await openList();
  const [item] = await openMenu(page.container, name);
  expect(item.textContent).toBe("Check details");
  await act(async () => item.click());
  await until(dialogIsIn);
  return page;
}
async function choose(control, option) {
  await act(() => {
    control.focus();
    control.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown" }));
  });
  await until(() => document.querySelector('[role="option"]'));
  const found = [...document.querySelectorAll('[role="option"]')].find(
    (one) => one.textContent === option
  );
  await act(() => {
    found.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    found.click();
  });
}

describe("The list", () => {
  const cellOf = (container, name) =>
    [...container.querySelectorAll("tbody tr")].find((one) => one.textContent.includes(name));

  test("Each traveller shows the check apart from the scan, and none where nothing came in", async () => {
    const { container } = await openList({
      travellers: [
        ...ROWS,
        row("t-5", "Ed Eriksson", { passportCheckStatus: "correction_required" }),
        row("t-6", "Flo Eriksson", { passportCheckStatus: "" }),
        row("t-7", "Gus Eriksson", { hasPassportScan: false, passportCheckStatus: "none" }),
        row("t-8", "Hal Eriksson", { hasPassportScan: false }),
      ],
    });
    const heads = [...container.querySelectorAll("thead th")].map((one) => one.textContent);
    const at = heads.findIndex((one) => one.includes("Details Check"));
    expect(heads[at - 1]).toContain("Passport Scan Status");
    const shown = (name) => cellOf(container, name).children[at];
    const badge = (name) => shown(name).querySelector('[data-slot="portal-badge"]');
    expect(badge("Anna Maria").textContent).toBe("Not checked");
    expect(badge("Cy").textContent).toBe("Verified");
    expect(badge("Ed").textContent).toBe("Correction required");
    // Amber means that someone has to act: only a correction does.
    const amber = ["Anna Maria", "Cy", "Ed"].filter((name) =>
      badge(name).className.includes("attention")
    );
    expect(amber).toEqual(["Ed"]);
    // Nothing came in, not theirs to see, and marked Received by hand with nothing to check.
    expect([badge("Di"), badge("Flo"), badge("Gus")]).toEqual([null, null, null]);
    // Details from Google Drive wait for a check, with no scan stored here and no expiry date read.
    // Whether the passport came in is another column, with its own word.
    expect(cellOf(container, "Di").children[at - 1].textContent).toBe("Pending");
    expect(badge("Hal").textContent).toBe("Not checked");
    const items = await openMenu(container, "Flo Eriksson");
    expect(items.map((item) => item.textContent)).toEqual(["Delete Document"]);
  });

  test("Someone who cannot open a scan sees no check and no way to one", async () => {
    const { container } = await openList({ canViewPassportScans: false, has: () => false });
    expect(container.textContent).not.toContain("Details Check");
    expect(container.querySelector('[aria-label^="More actions"]')).toBeNull();
  });

  test("Nothing is opened until the person presses, and then once", async () => {
    const page = await openList();
    const [item] = await openMenu(page.container, "Anna Maria Eriksson");
    await act(() => {
      for (const kind of ["pointerover", "mouseover", "mousemove"]) {
        item.dispatchEvent(new MouseEvent(kind, { bubbles: true }));
      }
      item.focus();
    });
    await page.show({ travellers: [...ROWS] });
    expect([server.calls, server.fetched]).toEqual([[], []]);
    const [again] = document.querySelectorAll('[role="menuitem"]');
    await act(async () => again.click());
    await until(dialogIsIn);
    await page.show({ travellers: [...ROWS] });
    await aMoment();
    expect(server.calls).toEqual([{ args: { travellerId: "t-1" }, name: OPEN }]);
    expect(server.fetched).toEqual(["/api/portal/files/passport/t-1?mode=preview"]);
  });
});

describe("The check", () => {
  test("The scan stands beside every field, each with its label and what to compare", async () => {
    server.answers[OPEN] = {
      ...DETAILS,
      warnings: ["number_mismatch", "sex_unconfirmed", "dateOfBirth_century"],
    };
    await check();
    await until(() => dialog().querySelector('[data-testid="viewer"]'));
    const viewer = dialog().querySelector('[data-testid="viewer"]');
    expect([viewer.dataset.kind, viewer.dataset.url]).toEqual(["image", "blob:scan-1"]);
    for (const [label, value] of [
      ["Passport number", "L898902C3"],
      ["Nationality", "UTOPIAN"],
      ["Date of birth", "12/08/1974"],
      ["Place of birth", "ZENITH"],
      ["Place of issue", "NORTHPORT"],
      ["Issue date", "16/04/2024"],
      ["Expiry date", "15/04/2034"],
    ]) {
      expect([label, field(label).value]).toEqual([label, value]);
    }
    expect(field("Sex").textContent).toContain("F (female)");
    for (const name of ["Not checked yet.", "Anna Maria Eriksson", "Surname", "Given names"]) {
      expect(text()).toContain(name);
    }
    expect(linesOf(field("Passport number"))).toContain("the two differ");
    expect(linesOf(field("Sex"))).toContain("one place only");
    expect(linesOf(field("Date of birth"))).toContain("12 August 1974.");
    expect(linesOf(field("Date of birth"))).toContain("1900s or the 2000s");
    expect(linesOf(field("Nationality"))).toBe("");
    for (const label of ["Place of birth", "Place of issue"]) {
      expect(linesOf(field(label))).toContain("Always compare this with the scan");
    }
    expect(text()).toContain("Look at these first: passport number, date of birth, sex.");
    expect(document.activeElement).toBe(field("Passport number"));
    for (const internal of ["revision", "MRZ", "payload", "machine-readable", "_mismatch"]) {
      expect(dialog().innerHTML).not.toContain(internal);
    }
  });

  test("An issue date that does not fit says that, and not that the passport shows it twice", async () => {
    const { issueDate: _left, ...fields } = FIELDS;
    server.answers[OPEN] = { ...DETAILS, fields, warnings: ["issueDate_mismatch"] };
    await check();
    expect(linesOf(field("Issue date"))).toContain("does not fit the other dates");
    expect(linesOf(field("Issue date"))).not.toContain("twice");
    expect(text()).toContain("Look at these first: issue date.");
  });

  test("The keyboard verifies one passport and opens the next, without the list", async () => {
    server.answers[OPEN] = ({ travellerId }) => ({
      ...DETAILS,
      fullName: ROWS.find(({ id }) => id === travellerId).fullName,
      travellerId,
    });
    const page = await check();
    // Enter in a field corrects nothing and decides nothing.
    await key({ key: "Enter" });
    expect(calls(DECIDE)).toEqual([]);
    await key({ ctrlKey: true, key: "Enter" });
    await until(() => findButton(dialog(), "Check next traveller"));
    expect(calls(DECIDE)).toEqual([
      {
        decision: "verified",
        fields: FIELDS,
        reason: undefined,
        revision: 7,
        shownName: SHOWN_NAME,
        travellerId: "t-1",
      },
    ]);
    expect(text()).toContain("Anna Maria Eriksson is marked verified.");
    expect(dialog().innerHTML).not.toContain("L898902C3");
    expect(addresses.freed).toEqual(addresses.made);
    // The list has moved on, and with a filter the decided traveller is gone from it.
    await page.show({ travellers: ROWS.filter(({ id }) => id !== "t-1") });
    expect(text()).toContain("Next: Bo Eriksson. 2 more passports in this list wait for a check.");
    expect(document.activeElement).toBe(findButton(dialog(), "Check next traveller"));
    await press("Check next traveller");
    await until(() => field("Passport number"));
    expect(text()).toContain("Check passport: Bo Eriksson");
    await key({ key: "Enter", metaKey: true });
    await until(() => findButton(dialog(), "Check next traveller"));
    // After the last row it goes on from the first.
    expect(text()).toContain(
      "Next: Zero Eriksson. 1 more passport in this list waits for a check."
    );
    await press("Check next traveller");
    await until(() => field("Passport number"));
    await key({ ctrlKey: true, key: "Enter" });
    await until(() => text().includes("No one else loaded in this list waits for a check."));
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement.textContent).toBe("Close");
    expect(calls(OPEN).map(({ travellerId }) => travellerId)).toEqual(["t-1", "t-2", "t-0"]);
  });

  test("The next traveller can be one whose details came without an expiry date, never one marked by hand", async () => {
    const page = await openList({
      travellers: [
        row("t-1", "Anna Maria Eriksson"),
        row("t-7", "Gus Eriksson", { hasPassportScan: false, passportCheckStatus: "none" }),
        row("t-8", "Hal Eriksson", { hasPassportScan: false }),
      ],
    });
    const [item] = await openMenu(page.container, "Anna Maria Eriksson");
    await act(async () => item.click());
    await until(dialogIsIn);
    await press("Mark verified");
    expect(text()).toContain("Next: Hal Eriksson. 1 more passport in this list waits for a check.");
  });

  test("A correction needs a reason from the list, and may lack fields", async () => {
    await check();
    await type("Place of issue", "");
    await press("Mark verified");
    expect(calls(DECIDE)).toEqual([]);
    expect(text()).toContain("Enter Place of issue.");
    await press("Needs correction");
    await until(() => field("What needs correcting") === document.activeElement);
    await press("Save as needs correction");
    expect(text()).toContain("Choose what needs correcting.");
    expect(calls(DECIDE)).toEqual([]);
    await choose(field("What needs correcting"), "A page is missing");
    await press("Save as needs correction");
    const { placeOfIssue: _left, ...rest } = FIELDS;
    expect(calls(DECIDE)).toEqual([
      {
        decision: "correction_required",
        fields: rest,
        reason: "page_missing",
        revision: 7,
        shownName: SHOWN_NAME,
        travellerId: "t-1",
      },
    ]);
    expect(text()).toContain("Anna Maria Eriksson is marked as needing a correction.");
  });

  test("A date that was cleared or is half typed is never sent as it was", async () => {
    await check();
    await type("Expiry date", "15/04/2");
    await act(async () => field("Expiry date").focus());
    await key({ ctrlKey: true, key: "Enter" });
    expect(text()).toContain("Enter a real date as DD/MM/YYYY.");
    await type("Expiry date", "");
    await key({ ctrlKey: true, key: "Enter" });
    expect(calls(DECIDE)).toEqual([]);
    await type("Date of birth", "12/08/2074");
    await key({ ctrlKey: true, key: "Enter" });
    expect(text()).toContain("12 August 2074 is in the future. Check the year.");
    await type("Date of birth", "12/08/1974");
    await type("Expiry date", "03/05/2033");
    expect(linesOf(field("Expiry date"))).toContain("3 May 2033.");
    await key({ ctrlKey: true, key: "Enter" });
    expect(calls(DECIDE).map(({ fields }) => fields.expiryDate)).toEqual(["2033-05-03"]);
  });

  test.each([
    ["Issue date", "16/04/05", "16/04/2005", { issueDate: "2005-04-16" }],
    ["Date of birth", "12/08/85", "12/08/1985", { dateOfBirth: "1985-08-12" }],
    ["Date of birth", "12/08/197", "12/08/1970", { dateOfBirth: "1970-08-12" }],
    ["Expiry date", "15/04/34", "15/04/2034", { expiryDate: "2034-04-15" }],
  ])(
    "%s typed as %s waits for its full year, however it is sent",
    async (label, short, full, sent) => {
      await check();
      await type(label, short);
      await act(async () => field(label).focus());
      await key({ ctrlKey: true, key: "Enter" });
      expect(calls(DECIDE)).toEqual([]);
      expect(field(label).value).toBe(short);
      expect(document.activeElement).toBe(field(label));
      expect(linesOf(field(label))).toContain("with all four digits of the year.");
      // Leaving the field for the button does not fill the year in either.
      await type(label, short);
      await act(async () => field(label).focus());
      await act(async () => findButton(dialog(), "Mark verified").focus());
      await press("Mark verified");
      expect([calls(DECIDE), field(label).value]).toEqual([[], short]);
      await type(label, full);
      await press("Mark verified");
      expect(calls(DECIDE).map(({ fields }) => fields)).toEqual([{ ...FIELDS, ...sent }]);
    }
  );

  test("A day from the calendar needs no typing", async () => {
    await check();
    await type("Issue date", "16/04/05");
    await act(async () => findButton(dialog(), "Mark verified").focus());
    const calendar = field("Issue date").parentElement.querySelector('input[type="date"]');
    await act(async () => typeInto(dom, calendar, "2005-04-17"));
    expect(field("Issue date").value).toBe("17/04/2005");
    await press("Mark verified");
    expect(calls(DECIDE)[0].fields.issueDate).toBe("2005-04-17");
  });

  test("A date saved as other text stops a verified passport, and may stay in a correction", async () => {
    server.answers[OPEN] = { ...DETAILS, fields: { ...FIELDS, issueDate: "April 2024" } };
    await check();
    expect(linesOf(field("Issue date"))).toContain("“April 2024” is not a full date.");
    await press("Mark verified");
    expect(calls(DECIDE)).toEqual([]);
    await press("Needs correction");
    await choose(field("What needs correcting"), "The scan is not clear enough");
    await press("Save as needs correction");
    expect(calls(DECIDE)[0].fields.issueDate).toBe("April 2024");
  });

  test("A stored date that is not a real day is shown as stored and stops a verified passport", async () => {
    server.answers[OPEN] = {
      ...DETAILS,
      fields: { ...FIELDS, expiryDate: "2030-02-31" },
    };
    await check();
    expect(linesOf(field("Expiry date"))).toContain("“2030-02-31” is not a full date.");
    expect(linesOf(field("Expiry date"))).not.toContain("3 March 2030");
    await press("Mark verified");
    expect(calls(DECIDE)).toEqual([]);
    expect(linesOf(field("Expiry date"))).toContain(
      "Type it as DD/MM/YYYY, with all four digits of the year."
    );
  });

  test("Closing drops the details everywhere, and typed changes are asked about first", async () => {
    const { container } = await check();
    await until(() => dialog().querySelector('[data-testid="viewer"]'));
    await type("Passport number", "L898902C4");
    await key({ key: "Escape" });
    await until(questionIsIn);
    await act(async () => findButton(document, "Keep editing").click());
    await until(dialogIsIn);
    expect(field("Passport number").value).toBe("L898902C4");
    await press("Close");
    await until(questionIsIn);
    await act(async () => findButton(document, "Discard changes").click());
    await until(dialogIsGone);
    await until(() => document.activeElement === menuOf(container, "Anna Maria Eriksson"));
    const kept = [
      document.documentElement.outerHTML,
      window.location.href,
      JSON.stringify({ ...window.localStorage }),
      JSON.stringify({ ...window.sessionStorage }),
      ...logged,
    ].join("\n");
    for (const value of ["L898902C", "UTOPIAN", "ZENITH", "NORTHPORT", "1974", "2034"]) {
      expect(kept).not.toContain(value);
    }
    expect(addresses.freed).toEqual(addresses.made);
    // Opened again, it starts from what the server has.
    const [item] = await openMenu(container, "Anna Maria Eriksson");
    await act(async () => item.click());
    await until(() => dialog() && field("Passport number"));
    expect(field("Passport number").value).toBe("L898902C3");
    expect(calls(OPEN)).toHaveLength(2);
  });

  test("Details that arrive after the window closed are not shown", async () => {
    let answer;
    server.answers[OPEN] = () =>
      new Promise((resolve) => {
        answer = resolve;
      });
    await check();
    expect(dialog().querySelector('[role="status"]').textContent).toContain("Opening the passport");
    await press("Close");
    await until(dialogIsGone);
    await act(async () => answer(DETAILS));
    await aMoment();
    expect([dialog(), server.fetched]).toEqual([null, []]);
  });
});

describe("What can stand in the way", () => {
  test("Nothing came in yet", async () => {
    server.answers[OPEN] = { ...DETAILS, fields: {}, hasScan: false, revision: 0 };
    await check();
    expect(text()).toContain("This traveller has no passport scan or details to check yet.");
    expect([findButton(dialog(), "Mark verified"), server.fetched]).toEqual([undefined, []]);
    expect(findButton(dialog(), "Check next traveller")).toBeDefined();
  });

  test("Details without a scan, and a scan without details", async () => {
    server.answers[OPEN] = { ...DETAILS, hasScan: false };
    await check();
    expect(text()).toContain("No scan is on file in the CRM.");
    expect(dialog().querySelector("a")).toBeNull();
    expect(field("Passport number").value).toBe("L898902C3");
    await unmount();
    server.answers[OPEN] = { ...DETAILS, fields: {}, warnings: ["several_passports"] };
    await check();
    expect(text()).toContain("There is more than one passport on this scan");
    await unmount();
    server.answers[OPEN] = { ...DETAILS, fields: {} };
    await check();
    expect(text()).toContain("No details are saved for this scan yet.");
    expect(text()).not.toContain("No details were read");
  });

  test.each([
    ["who decides", true],
    ["who may only look", false],
  ])(
    "Details read from Google Drive lead someone %s to their scan there",
    async (_who, canDecide) => {
      server.answers[OPEN] = { ...DETAILS, canDecide, driveFileId: "file/1?x", hasScan: false };
      await check();
      const pane = dialog().querySelector('[aria-label="Passport scan"]');
      const [link, ...others] = pane.querySelectorAll("a");
      expect(others).toEqual([]);
      expect(link.textContent).toBe("Open the scan in Google Drive (opens in a new tab)");
      expect(link.href).toBe("https://drive.google.com/file/d/file%2F1%3Fx/view");
      expect([link.target, link.rel]).toEqual(["_blank", "noopener noreferrer"]);
      // Drive answers for itself: the pane only says so.
      expect(pane.textContent).toContain("only if your Google account has access");
      expect(server.fetched).toEqual([]);
      expect(findButton(dialog(), "Mark verified") !== undefined).toBe(canDecide);
    }
  );

  test("A scan stored in the CRM shows as before, with no way to Google Drive", async () => {
    await check();
    await until(() => dialog().querySelector('[data-testid="viewer"]'));
    expect(dialog().querySelector("a")).toBeNull();
    expect(text()).not.toContain("Google Drive");
  });

  test("Details that cannot be read are typed again", async () => {
    server.answers[OPEN] = { ...DETAILS, detailsUnreadable: true, fields: {}, hasScan: false };
    await check();
    expect(text()).toContain("cannot be read any more. Type them again");
    expect(field("Passport number").value).toBe("");
  });

  test("The same number on the Job Card names the other traveller, and the server's words stay", async () => {
    const refusal =
      "Bo Eriksson on this Job Card has the same passport number. Correct one of them before marking this passport verified.";
    server.answers = {
      [DECIDE]: new ConvexError(refusal),
      [OPEN]: { ...DETAILS, duplicateTraveller: { fullName: "Bo Eriksson", id: "t-2" } },
    };
    await check();
    expect(text()).toContain("Bo Eriksson on this Job Card has the same passport number.");
    await press("Mark verified");
    const alerts = [...dialog().querySelectorAll('[role="alert"]')].map((one) => one.textContent);
    expect(alerts).toContain(refusal);
    expect(field("Passport number").value).toBe("L898902C3");
    expect(findButton(dialog(), "Mark verified").disabled).toBe(false);
  });

  test("Changed while open: what was typed stays, and is shown beside the new details", async () => {
    server.answers[DECIDE] = new ConvexError(STALE);
    await check();
    await type("Passport number", "L898902C9");
    await press("Mark verified");
    expect(text()).toContain(STALE);
    expect(text()).toContain("What you typed is still here");
    expect(field("Passport number").value).toBe("L898902C9");
    expect(calls(OPEN)).toHaveLength(1);
    server.answers[OPEN] = { ...DETAILS, fields: { ...FIELDS, number: "X1234567" }, revision: 9 };
    server.answers[DECIDE] = { revision: 10, status: "verified" };
    await press("Open it again");
    await until(() => field("Passport number")?.value === "X1234567");
    expect(linesOf(field("Passport number"))).toContain("Before it changed, you had “L898902C9”.");
    expect(linesOf(field("Nationality"))).toBe("");
    expect(calls(OPEN)).toHaveLength(2);
    await press("Mark verified");
    expect(calls(DECIDE).at(-1).revision).toBe(9);
  });

  test("Renamed while open: it says so, and opens again under the new name", async () => {
    server.answers[DECIDE] = new ConvexError(NAME_CHANGED);
    await check();
    await type("Passport number", "L898902C9");
    await press("Mark verified");
    expect(text()).toContain(NAME_CHANGED);
    expect(text()).toContain("What you typed is still here");
    expect(findButton(dialog(), "Mark verified")).toBeUndefined();
    const renamed = { ...SHOWN_NAME, fullName: "Anna Maria Lind", surname: "Lind" };
    server.answers[OPEN] = { ...DETAILS, ...renamed, revision: 9 };
    server.answers[DECIDE] = { revision: 10, status: "verified" };
    await press("Open it again");
    await until(() => text().includes("Check passport: Anna Maria Lind"));
    expect(text()).not.toContain("Anna Maria Eriksson");
    await press("Mark verified");
    expect(calls(DECIDE).at(-1)).toMatchObject({ revision: 9, shownName: renamed });
    expect(text()).toContain("Anna Maria Lind is marked verified.");
  });

  test("Refused, too many at once, and no connection: each says so and opens nothing by itself", async () => {
    server.answers[OPEN] = new ConvexError("FORBIDDEN");
    await check();
    expect(dialog().querySelector('[role="alert"]').textContent).toBe(
      "You do not have access to this passport. Ask Operations or an Admin."
    );
    server.answers[OPEN] = new ConvexError({
      code: "PORTAL_FILE_RATE_LIMITED",
      retryAfterSeconds: 21,
    });
    await press("Try again");
    expect(text()).toContain("Wait 21 seconds, then try again.");
    server.answers[OPEN] = new TypeError("Failed to fetch");
    await press("Try again");
    expect(text()).toContain("Check your connection and try again.");
    await aMoment();
    expect(calls(OPEN)).toHaveLength(3);
    server.answers[OPEN] = DETAILS;
    await press("Try again");
    expect(field("Passport number").value).toBe("L898902C3");
  });

  test("Someone who may only look gets the details as text and no decision", async () => {
    server.answers[OPEN] = { ...DETAILS, canDecide: false, warnings: ["number_unconfirmed"] };
    await check();
    expect(text()).toContain("You can look at these details, but not change them");
    expect(text()).toContain("Not checked yet.");
    expect(text()).toContain("12 August 1974");
    expect(text()).toContain("one place only");
    expect(dialog().querySelector("input, form")).toBeNull();
    expect(findButton(dialog(), "Mark verified")).toBeUndefined();
    expect(findButton(dialog(), "Needs correction")).toBeUndefined();
  });

  test("A decided passport says who decided, when and why", async () => {
    const checkedAt = new Date(2026, 11, 20, 10, 30).getTime();
    server.answers[OPEN] = { ...DETAILS, checkedAt, checkedByName: "Nils", status: "verified" };
    await check("Cy Eriksson");
    expect(text()).toContain("Marked verified by Nils on 20/12/2026");
    expect(text()).not.toContain("Not checked");
    await unmount();
    server.answers[OPEN] = {
      ...DETAILS,
      checkedAt,
      checkedByName: "Nils",
      reason: "scan_unclear",
      status: "correction_required",
    };
    await check("Cy Eriksson");
    expect(text()).toContain("Needs a correction: The scan is not clear enough. Marked by Nils");
  });

  test("An expired passport says so and can still be verified", async () => {
    const fields = { ...FIELDS, expiryDate: "2012-04-15", issueDate: "2002-04-16" };
    server.answers[OPEN] = { ...DETAILS, fields };
    await check();
    expect(linesOf(field("Expiry date"))).toContain("This passport has expired.");
    await press("Mark verified");
    expect(calls(DECIDE)[0]).toMatchObject({ decision: "verified", fields });
  });

  test("A scan that is on its way, refused or not drawable says so, and loads again on a press", async () => {
    const answers = [
      () => Response.json({ status: "preparing" }, { status: 202 }),
      () => Response.json({ error: "Too many file downloads." }, { status: 429 }),
      () => file(),
    ];
    globalThis.fetch = (url) => {
      server.fetched.push(String(url));
      return Promise.resolve(answers[Math.min(server.fetched.length, answers.length) - 1]());
    };
    await check();
    expect(text()).toContain("Loading the scan");
    // The details can be read meanwhile.
    expect(field("Passport number").value).toBe("L898902C3");
    await until(() => text().includes("Too many file downloads."));
    await aMoment();
    expect(server.fetched).toHaveLength(2);
    await press("Load the scan again");
    await until(() => dialog().querySelector('[data-testid="viewer"]'));
    await press("viewer ready");
    expect(findButton(dialog(), "Zoom in")).toBeDefined();
    await press("viewer fails");
    expect(text()).toContain("This scan could not be drawn.");
    expect(text()).not.toContain("raw text");
    expect(calls(OPEN)).toHaveLength(1);
  });

  test("While a decision is on its way it is sent once, and the window stays", async () => {
    let answer;
    server.answers[DECIDE] = () =>
      new Promise((resolve) => {
        answer = resolve;
      });
    await check();
    await key({ ctrlKey: true, key: "Enter" });
    await key({ ctrlKey: true, key: "Enter" });
    await key({ key: "Escape" });
    await aMoment();
    expect(calls(DECIDE)).toHaveLength(1);
    expect(findButton(dialog(), "Saving…").disabled).toBe(true);
    await act(async () => answer({ revision: 8, status: "verified" }));
    expect(text()).toContain("is marked verified");
  });
});
