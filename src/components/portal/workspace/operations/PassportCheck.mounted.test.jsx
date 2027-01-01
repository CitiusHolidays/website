import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { act, Fragment, StrictMode, useState } from "react";
import { aMoment, dialogIsGone, dialogIsIn, until } from "../../portalTestWaits";
import { findButton, installPortalDom, typeInto } from "../officeCheckIn/officeCheckInTestHarness";

// The specimen passport of the ICAO standard. No real traveller is in these tests.
const dom = installPortalDom("https://citius.test/portal/passport");
const OPEN = "crm/passportCheck:openPassportCheck";
const PICTURE = "crm/tripPassportActions:getPicture";
const READ = "crm/tripPassportActions:readTravellerPicture";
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
mock.module("@/lib/auth-client", () => ({
  authClient: { convex: { token: async () => ({ data: { token: "convex-token" } }) } },
}));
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
  // Bun's navigator does not say, and a screen that is offline says so instead of "Loading".
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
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
    import("../../operations/panels/ComparePanel"),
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
  said.length = 0;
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

/** The side panel takes the focus when it opens. */
const takeFocus = (panel) => panel?.focus();
/** What the panel hands on once a passport is decided. */
const said = [];
/** Rows with one button each, and the passport that was pressed. */
function CheckList({ travellers = ROWS }) {
  const { CompareOne } = modules;
  const [person, setPerson] = useState(null);
  const goOn = (message) => {
    said.push(message);
    setPerson(null);
  };
  return (
    <>
      {travellers.map((one) => (
        <button key={one.id} onClick={() => setPerson(one)} type="button">
          Check {one.fullName}
        </button>
      ))}
      {person ? (
        <div ref={takeFocus} role="dialog" tabIndex={-1}>
          <CompareOne key={person.id} left={1} onNext={goOn} person={person} />
          <button onClick={() => setPerson(null)} type="button">
            Close
          </button>
        </div>
      ) : null}
    </>
  );
}
async function openList({ Around = Fragment, ...props } = {}) {
  const { domAnimation, LazyMotion, PortalConfirmProvider, PortalToastProvider } = modules;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const show = (more) =>
    act(async () =>
      root.render(
        <Around>
          <LazyMotion features={domAnimation}>
            <PortalToastProvider>
              <PortalConfirmProvider>
                <CheckList {...props} {...more} />
              </PortalConfirmProvider>
            </PortalToastProvider>
          </LazyMotion>
        </Around>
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

const opener = (container, name) => findButton(container, `Check ${name}`);
/** Opens a traveller's check from the row, as a person does. */
async function check(name = "Anna Maria Eriksson") {
  const page = await openList();
  await act(async () => opener(page.container, name).click());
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

describe("The check", () => {
  test("Opens under next dev, where React mounts twice, and still writes one access record", async () => {
    const { container } = await openList({ Around: StrictMode });
    await act(async () => opener(container, "Anna Maria Eriksson").click());
    await until(() => dialog()?.querySelector('[data-testid="viewer"]'));
    expect(field("Passport number").value).toBe("L898902C3");
    expect(server.calls.filter(({ name }) => name === OPEN)).toHaveLength(1);
    // Closing it for good still lets go of the picture.
    await press("Close");
    await until(() => addresses.freed.includes("blob:scan-1"));
  });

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

  test("The keyboard says that a passport matches, and its details are gone at once", async () => {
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
    await until(() => said.length === 1);
    expect(calls(DECIDE)).toEqual([
      {
        answersDuplicate: true,
        decision: "verified",
        fields: FIELDS,
        reason: undefined,
        revision: 7,
        shownName: SHOWN_NAME,
        travellerId: "t-1",
      },
    ]);
    expect(said).toEqual(["Anna Maria Eriksson is compared."]);
    expect(document.documentElement.outerHTML).not.toContain("L898902C3");
    expect(addresses.freed).toEqual(addresses.made);
    // The command key of a Mac does the same.
    await act(async () => opener(page.container, "Bo Eriksson").click());
    await until(() => dialog() && field("Passport number"));
    await key({ key: "Enter", metaKey: true });
    await until(() => said.length === 2);
    expect(calls(OPEN).map(({ travellerId }) => travellerId)).toEqual(["t-1", "t-2"]);
  });

  test("A correction needs a reason from the list, and may lack fields", async () => {
    await check();
    await type("Place of issue", "");
    await press("It matches");
    expect(calls(DECIDE)).toEqual([]);
    expect(text()).toContain("Enter Place of issue.");
    await press("Needs a correction");
    await until(() => field("What needs correcting") === document.activeElement);
    await press("Send back");
    expect(text()).toContain("Choose what needs correcting.");
    expect(calls(DECIDE)).toEqual([]);
    await choose(field("What needs correcting"), "A page is missing");
    await press("Send back");
    const { placeOfIssue: _left, ...rest } = FIELDS;
    expect(calls(DECIDE)).toEqual([
      {
        answersDuplicate: true,
        decision: "correction_required",
        fields: rest,
        reason: "page_missing",
        revision: 7,
        shownName: SHOWN_NAME,
        travellerId: "t-1",
      },
    ]);
    expect(said).toEqual(["Anna Maria Eriksson waits under To correct."]);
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
      await act(async () => findButton(dialog(), "It matches").focus());
      await press("It matches");
      expect([calls(DECIDE), field(label).value]).toEqual([[], short]);
      await type(label, full);
      await press("It matches");
      expect(calls(DECIDE).map(({ fields }) => fields)).toEqual([{ ...FIELDS, ...sent }]);
    }
  );

  test("A day from the calendar needs no typing", async () => {
    await check();
    await type("Issue date", "16/04/05");
    await act(async () => findButton(dialog(), "It matches").focus());
    const calendar = field("Issue date").parentElement.querySelector('input[type="date"]');
    await act(async () => typeInto(dom, calendar, "2005-04-17"));
    expect(field("Issue date").value).toBe("17/04/2005");
    await press("It matches");
    expect(calls(DECIDE)[0].fields.issueDate).toBe("2005-04-17");
  });

  test("A date saved as other text stops a verified passport, and may stay in a correction", async () => {
    server.answers[OPEN] = { ...DETAILS, fields: { ...FIELDS, issueDate: "April 2024" } };
    await check();
    expect(linesOf(field("Issue date"))).toContain("“April 2024” is not a full date.");
    await press("It matches");
    expect(calls(DECIDE)).toEqual([]);
    await press("Needs a correction");
    await choose(field("What needs correcting"), "The scan is not clear enough");
    await press("Send back");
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
    await press("It matches");
    expect(calls(DECIDE)).toEqual([]);
    expect(linesOf(field("Expiry date"))).toContain(
      "Type it as DD/MM/YYYY, with all four digits of the year."
    );
  });

  test("Closing drops the details everywhere", async () => {
    const { container } = await check();
    await until(() => dialog().querySelector('[data-testid="viewer"]'));
    await type("Passport number", "L898902C4");
    await press("Close");
    await until(dialogIsGone);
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
    await act(async () => opener(container, "Anna Maria Eriksson").click());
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
  test("Nothing came in yet, for someone who may only look", async () => {
    server.answers[OPEN] = {
      ...DETAILS,
      canDecide: false,
      fields: {},
      hasScan: false,
      revision: 0,
    };
    await check();
    expect(text()).toContain("This traveller has no passport scan or details to check yet.");
    expect([findButton(dialog(), "It matches"), server.fetched]).toEqual([undefined, []]);
  });

  test("Details without a scan, and a scan without details", async () => {
    server.answers[OPEN] = { ...DETAILS, hasScan: false };
    await check();
    expect(text()).toContain("The CRM has no picture of this passport yet.");
    expect(field("Upload the passport")).toBeDefined();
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
  ])("A passport that only Google Drive has is shown to someone %s", async (_who, canDecide) => {
    server.answers[OPEN] = { ...DETAILS, canDecide, driveFileId: "file/1?x", hasScan: false };
    server.answers[PICTURE] = {
      bytes: new Uint8Array([1, 2, 3]).buffer,
      mimeType: "image/jpeg",
      status: "picture",
    };
    await check();
    await until(() => dialog().querySelector('[data-testid="viewer"]'));
    expect(calls(PICTURE)).toEqual([{ of: { kind: "traveller", travellerId: "t-1" } }]);
    // The server brings it: no Drive address reaches the page.
    expect(dialog().innerHTML).not.toContain("drive.google.com");
    expect(dialog().innerHTML).not.toContain("file/1");
    expect(findButton(dialog(), "It matches") !== undefined).toBe(canDecide);
  });

  test.each([
    ["gone_from_drive", "the file is no longer there"],
    ["drive_off", "Google Drive is not connected"],
    ["unreadable", "cannot be shown"],
    ["none", "has no picture"],
  ])("No picture (%s) says why, and offers the upload in its place", async (status, words) => {
    server.answers[OPEN] = { ...DETAILS, driveFileId: "file-1", hasScan: false };
    server.answers[PICTURE] = { status };
    await check();
    await until(() => text().includes(words));
    expect(field("Upload the passport")).toBeDefined();
    await unmount();
    server.answers[OPEN] = { ...DETAILS, canDecide: false, driveFileId: "f", hasScan: false };
    await check();
    await until(() => text().includes(words));
    expect(field("Upload the passport")).toBeUndefined();
  });

  test("Google Drive that does not answer is asked again on a press", async () => {
    server.answers[OPEN] = { ...DETAILS, driveFileId: "file-1", hasScan: false };
    server.answers[PICTURE] = { status: "drive_unavailable" };
    await check();
    await until(() => text().includes("Google Drive did not answer."));
    await press("Load the scan again");
    expect(calls(PICTURE)).toHaveLength(2);
  });

  test("An upload shows in its place and fills in the blanks, and what was typed stays", async () => {
    server.answers[OPEN] = { ...DETAILS, fields: {}, hasScan: false, revision: 0 };
    await check();
    await type("Passport number", "TYPED123");
    let read;
    server.answers[READ] = () =>
      new Promise((resolve) => {
        read = resolve;
      });
    server.answers[OPEN] = { ...DETAILS, fields: {}, revision: 9 };
    const input = field("Upload the passport");
    const choosePicture = () =>
      act(() => {
        Object.defineProperty(input, "files", {
          configurable: true,
          value: [new File([new Uint8Array([255, 216, 255])], "Anna passport.jpg")],
        });
        input.dispatchEvent(new Event("change", { bubbles: true }));
        return Promise.resolve();
      });
    const sent = [];
    const answers = [
      Response.json({ message: "Upload a JPEG, PNG, HEIC or PDF file." }, { status: 415 }),
      Response.json({ stored: true }),
    ];
    globalThis.fetch = (url, init) => {
      if (init?.method === "POST") {
        sent.push({ headers: init.headers, url: String(url) });
        return Promise.resolve(answers.shift());
      }
      return Promise.resolve(file());
    };
    await choosePicture();
    await until(() => text().includes("Upload a JPEG, PNG, HEIC or PDF file."));
    await choosePicture();
    await until(() => dialog().querySelector('[data-testid="viewer"]'));
    expect(text()).toContain("Reading the passport");
    expect(sent[1].headers["X-Traveller-Id"]).toBe("t-1");
    expect(JSON.stringify(sent)).not.toContain("Anna passport");
    await act(() => {
      read({
        fields: FIELDS,
        status: "read",
        warnings: ["number_unconfirmed", "nationality_unconfirmed"],
      });
      return Promise.resolve();
    });
    await until(() => text().includes("the blank fields are filled in"));
    expect(field("Passport number").value).toBe("TYPED123");
    expect(field("Nationality").value).toBe("UTOPIAN");
    // Only what was read is in doubt, and nobody is told to type what is there.
    expect(field("Nationality").closest("[data-doubtful]")).not.toBeNull();
    expect(field("Passport number").closest("[data-doubtful]")).toBeNull();
    expect(text()).not.toContain("No details are saved");
    await press("It matches");
    expect(calls(DECIDE)[0]).toMatchObject({
      fields: { ...FIELDS, number: "TYPED123" },
      revision: 9,
    });
  });

  test("A scan stored in the CRM can be downloaded, with no way to Google Drive", async () => {
    await check();
    await until(() => dialog().querySelector('[data-testid="viewer"]'));
    const links = [...dialog().querySelectorAll("a")];
    expect(links.map((link) => [link.textContent.trim(), link.getAttribute("href")])).toEqual([
      ["Download", "/api/portal/files/passport/t-1"],
    ]);
    // Without the attribute the page's own viewer would take the press, or the page would be left.
    expect(links[0].hasAttribute("download")).toBe(true);
    expect(text()).not.toContain("Google Drive");
  });

  test("Details that cannot be read are typed again", async () => {
    server.answers[OPEN] = { ...DETAILS, detailsUnreadable: true, fields: {}, hasScan: false };
    await check();
    // With no scan there is nothing to type them from but the passport.
    expect(text()).toContain("Upload the passport, or type them from the passport itself.");
    expect(text()).not.toContain("from the scan");
    expect(field("Passport number").value).toBe("");
  });

  test("The same number on the Job Card names the other traveller, and the server's words stay", async () => {
    const refusal =
      "Bo Eriksson on this Job Card has the same passport number. Correct one of them before marking this passport verified.";
    server.answers = {
      [DECIDE]: { duplicateOf: "Bo Eriksson" },
      [OPEN]: { ...DETAILS, duplicateTraveller: { fullName: "Bo Eriksson", id: "t-2" } },
    };
    await check();
    expect(text()).toContain("Bo Eriksson on this Job Card has the same passport number.");
    await press("It matches");
    const alerts = [...dialog().querySelectorAll('[role="alert"]')].map((one) => one.textContent);
    expect(alerts).toContain(refusal);
    expect(field("Passport number").value).toBe("L898902C3");
    expect(findButton(dialog(), "It matches").disabled).toBe(false);
  });

  test("Changed while open: what was typed stays, and is shown beside the new details", async () => {
    server.answers[DECIDE] = new ConvexError(STALE);
    await check();
    await type("Passport number", "L898902C9");
    await press("It matches");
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
    await press("It matches");
    expect(calls(DECIDE).at(-1).revision).toBe(9);
  });

  test("Renamed while open: it says so, and opens again under the new name", async () => {
    server.answers[DECIDE] = new ConvexError(NAME_CHANGED);
    await check();
    await type("Passport number", "L898902C9");
    await press("It matches");
    expect(text()).toContain(NAME_CHANGED);
    expect(text()).toContain("What you typed is still here");
    expect(findButton(dialog(), "It matches")).toBeUndefined();
    const renamed = { ...SHOWN_NAME, fullName: "Anna Maria Lind", surname: "Lind" };
    server.answers[OPEN] = { ...DETAILS, ...renamed, revision: 9 };
    server.answers[DECIDE] = { revision: 10, status: "verified" };
    await press("Open it again");
    await until(() => text().includes("Anna Maria Lind"));
    expect(text()).not.toContain("Anna Maria Eriksson");
    await press("It matches");
    expect(calls(DECIDE).at(-1)).toMatchObject({ revision: 9, shownName: renamed });
    expect(said).toHaveLength(1);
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
    expect(findButton(dialog(), "It matches")).toBeUndefined();
    expect(findButton(dialog(), "Needs a correction")).toBeUndefined();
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
    await press("It matches");
    expect(calls(DECIDE)[0]).toMatchObject({ decision: "verified", fields });
  });

  test("A date that cannot be right is called wrong, and not expired", async () => {
    const fields = { ...FIELDS, expiryDate: "1930-04-18", issueDate: "2016-04-19" };
    server.answers[OPEN] = { ...DETAILS, fields };
    await check();
    expect(linesOf(field("Expiry date"))).toContain("This date looks wrong.");
    expect(linesOf(field("Expiry date"))).not.toContain("expired");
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
    expect(text()).toContain("This scan could not be drawn. Try again, or download it.");
    expect(dialog().querySelector("a[download]")).not.toBeNull();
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
    expect(said).toEqual(["Anna Maria Eriksson is compared."]);
  });
});
