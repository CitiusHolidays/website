import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { act, useState } from "react";
import ts from "typescript";
import { dialogIsIn, until } from "./portalTestWaits";
import { installPortalDom, typeInto } from "./workspace/officeCheckIn/officeCheckInTestHarness";

// What is typed while a form saves must not be lost: the fields wait, and keep their words.
const dom = installPortalDom("https://citius.test/portal/queries");
// Without this the page reads as offline, and a form then sends nothing.
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: dom.window.navigator,
});
const nothing = () => undefined;
const LOSES_TRIP = ["Made-up Person"];
/** The saves on their way, each answered by the test. */
const saves = [];
let parts;
let root;

const send = () => () =>
  new Promise((resolve, reject) => {
    saves.push({ reject, resolve });
  });

beforeAll(async () => {
  mock.module("convex/react", () => ({
    useAction: send,
    useConvex: () => ({ query: nothing }),
    useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
    useMutation: send,
    usePaginatedQuery: () => ({ loadMore: nothing, results: [], status: "Exhausted" }),
    useQueries: () => ({}),
    useQuery: () => LOSES_TRIP,
  }));
  const loaded = await Promise.all([
    import("react-dom/client"),
    import("@/components/ui/application-checkbox"),
    import("@/components/ui/application-radio"),
    import("./PortalConfirmDialog"),
    import("./PortalForm"),
    import("./PortalModalForm"),
    import("./PortalPanel"),
    import("./PortalToast"),
    import("./SaveViewDialog"),
    import("./destinations/AddDestinationDialog"),
    import("./jobCard/TripAccessForm"),
    import("./paymentReview/PaymentPanel"),
    import("./travellerApp/parts/destination/TripNoteForm"),
    import("./travellerApp/parts/destination/useTripNote"),
    import("./workspace/inboundLeads/InboundLeadTriage"),
    import("./workspace/officeCheckIn/DeleteSessionForm"),
    import("./workspace/officeCheckIn/OfficeSettingsDialog"),
    import("./workspace/officeCheckIn/OfficeSetupPanel"),
    import("./workspace/officeCheckIn/TeamRecordDialogs"),
    import("./workspace/operations/PassportCheckForm"),
    import("./workspace/operations/PassportUploadModal"),
  ]);
  parts = Object.assign({}, ...loaded);
  parts.SaveViewDialog = loaded.find((one) => one.default?.name === "SaveViewDialog").default;
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  saves.length = 0;
  document.body.replaceChildren();
});
afterAll(() => {
  mock.restore();
  dom.window.close();
});

async function show(element) {
  root = parts.createRoot(document.body.appendChild(document.createElement("main")));
  await act(async () =>
    root.render(
      <parts.PortalToastProvider>
        <parts.PortalConfirmProvider>{element}</parts.PortalConfirmProvider>
      </parts.PortalToastProvider>
    )
  );
  await until(() => (document.querySelector('[role="dialog"]') ? dialogIsIn() : theForm()));
}
const theForm = () => document.querySelector("form");
const FIELDS = 'input:not([type="hidden"], [aria-hidden="true"]), textarea, select';
/** The fields and choices that take something from a person now. */
const open = () =>
  [...theForm().querySelectorAll(`${FIELDS}, [role="checkbox"], [role="radio"], [role="combobox"]`)]
    .filter(
      (field) => !(field.matches(":disabled") || field.getAttribute("aria-disabled") === "true")
    )
    .map((field) => field.getAttribute("aria-label") || field.id || field.name || field.role);
const type = (field, text) => act(() => typeInto(dom, field, text));
const fieldNamed = (label) => {
  const named = [...theForm().querySelectorAll("label")].find((one) =>
    one.textContent.startsWith(label)
  );
  return document.getElementById(named.htmlFor);
};
const submit = () =>
  act(async () =>
    theForm().dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }))
  );

const SESSION = {
  _id: "officeCheckIns_1",
  admission: "admitted",
  clockIn: { outcome: "pass", reasons: ["matched_office"] },
  clockInAt: Date.UTC(2026, 10, 5, 3, 45),
  clockOutAt: Date.UTC(2026, 10, 5, 12, 0),
  officeId: "offices_1",
  source: "manager_entry",
  staffId: "staff_1",
  status: "closed",
  workDate: "2026-11-05",
};
const OFFICE = {
  active: true,
  assignedStaff: 1,
  city: "Pune",
  code: "PUN",
  id: "offices_1",
  name: "Pune office",
  rule: {
    enforcementMode: "report_only",
    geofence: null,
    networks: [{ cidr: "203.0.113.0/24", kind: "office", label: "Main line" }],
    requirement: "network",
    timeZone: "Asia/Kolkata",
    version: 2,
  },
};
const PASSPORT = {
  canDecide: true,
  checkedAt: null,
  checkedByName: "",
  detailsUnreadable: false,
  driveFileId: null,
  duplicateTraveller: null,
  fields: {
    dateOfBirth: "1974-08-12",
    expiryDate: "2034-04-15",
    issueDate: "2024-04-16",
    nationality: "UTOPIAN",
    number: "L898902C3",
    placeOfBirth: "ZENITH",
    placeOfIssue: "NORTHPORT",
    sex: "F",
  },
  fullName: "Anna Eriksson",
  givenNames: "Anna",
  hasScan: true,
  reason: null,
  revision: 7,
  status: "pending",
  surname: "Eriksson",
  travellerId: "t-1",
  warnings: [],
};
const PAYMENT = {
  amountMinor: 1_249_990,
  canCheck: true,
  checked: null,
  currency: "INR",
  expectedMinor: 1_250_000,
  id: "booking:1",
  invoiceId: null,
  kind: "booking_amount",
  paymentId: "cf-1",
  refundedMinor: 0,
  since: Date.UTC(2026, 11, 30),
  subject: "Made-up Yatra",
};
const LEAD = {
  _id: "inboundQueryIntents_1",
  clientName: "Made-up Client",
  destination: "Goa",
  notes: "",
  paxCount: 2,
};

/** Each form that lost what was typed: how it opens, and a field with words in it. */
const FORMS = {
  "Add a destination": [
    () => <parts.AddDestinationDialog guides={[]} onAdded={nothing} onClose={nothing} open />,
    "Name of the place",
    "Kashmir",
  ],
  "Add an entry for a colleague": [
    () => (
      <parts.TeamRecordDialog
        deletion={null}
        onClose={nothing}
        target={{
          row: {
            canReview: true,
            checkIn: null,
            name: "Asha Rao",
            officeName: "Pune office",
            sessions: [],
            staffId: "staff_1",
            timeZone: "Asia/Kolkata",
          },
          workDate: "2026-11-05",
        }}
      />
    ),
    "Reason",
    "Forgot to clock in",
    () => type(fieldNamed("Clock-in time"), "09:15"),
  ],
  "Check a passport": [
    () => (
      <parts.PassportCheckForm
        details={PASSPORT}
        onDecided={nothing}
        onOpenAgain={nothing}
        savingRef={{ current: false }}
        scanPane={null}
      />
    ),
    "Place of birth",
    "NORTH ZENITH",
  ],
  "Convert a lead": [
    () => <parts.InboundLeadTriage lead={LEAD} onDone={nothing} />,
    "Destination",
    "South Goa",
  ],
  "Delete a session": [
    () => (
      <parts.PortalPanel onClose={nothing} open>
        <parts.DeleteSessionForm
          deletion="trail"
          onBack={nothing}
          onBusyChange={nothing}
          onDone={nothing}
          personName="Asha Rao"
          session={SESSION}
          subtitle="Thursday"
          timeZone="Asia/Kolkata"
        />
      </parts.PortalPanel>
    ),
    "Reason",
    "A test clock-in",
  ],
  "Edit an office": [
    () => <parts.OfficeSettingsDialog office={OFFICE} onClose={nothing} />,
    "Reason for the change",
    "A second line came in",
  ],
  "Mark a payment as checked": [
    () => <parts.PaymentPanel onClose={nothing} open row={PAYMENT} />,
    "Reason",
    "Refunded by hand",
  ],
  "Take a trip away": [
    () => (
      <parts.TripAccessForm
        change={{ kind: "take", person: { fromInvite: true, name: "Asha Rao", tripId: "trip_1" } }}
        focusAfter={() => null}
        onClose={nothing}
        open
      />
    ),
    "Reason",
    "Opened by somebody else",
  ],
};

describe("While it saves, a form takes nothing and keeps what is typed", () => {
  test.each(Object.keys(FORMS))("%s", async (name) => {
    const [element, label, words, before = nothing] = FORMS[name];
    await show(element());
    await before();
    const field = fieldNamed(label);
    await type(field, words);
    act(() => field.focus());
    expect(open().length).toBeGreaterThan(0);
    await submit();
    await until(() => saves.length > 0);
    expect(saves).toHaveLength(1);
    expect(open()).toEqual([]);
    // A browser takes the focus from a field that is switched off.
    act(() => field.blur());
    await act(async () => saves[0].reject(new Error("The server refused this")));
    await until(() => open().length > 0);
    expect(fieldNamed(label)).toBe(field);
    expect(field.value).toBe(words);
    expect(document.activeElement).toBe(field);
  });

  test("Save the current view", async () => {
    const dialog = (saving) => (
      <parts.SaveViewDialog onClose={nothing} onSave={nothing} open saving={saving} />
    );
    function View() {
      const [saving, setSaving] = useState(false);
      return (
        <>
          <button id="switch" onClick={() => setSaving(!saving)} type="button">
            switch
          </button>
          {dialog(saving)}
        </>
      );
    }
    await show(<View />);
    await type(fieldNamed("View name"), "My open queries");
    await act(async () => document.querySelector("#switch").click());
    expect(open()).toEqual([]);
    expect(fieldNamed("View name").value).toBe("My open queries");
  });

  test("a passport upload, whose Close button goes on working", async () => {
    await show(
      <parts.PassportUploadModal
        isUploading
        onClose={nothing}
        onSubmit={nothing}
        passportForm={{ dateOfBirth: "", expiryDate: "", nationality: "", number: "Z1234567" }}
        setPassportForm={nothing}
        uploadError=""
        uploadTraveller={{ fullName: "Asha Rao", id: "t-1" }}
      />
    );
    expect(open()).toEqual([]);
    expect(theForm().querySelector('[aria-label="Close"]').matches(":disabled")).toBe(false);
  });
});

describe("The shared form", () => {
  function Sample({ saving }) {
    const { Checkbox, PortalForm, Radio, RadioGroup, Input } = parts;
    return (
      <>
        <button id="elsewhere" type="button">
          elsewhere
        </button>
        <PortalForm onSubmit={nothing} saving={saving}>
          <Input fieldKey="name" label="Name" onChange={nothing} value="Asha" />
          <Checkbox aria-label="Tick" checked={false} onCheckedChange={nothing} />
          <RadioGroup aria-label="Choice" value="a">
            <Radio aria-label="One" value="a" />
          </RadioGroup>
          <button type="submit">Save</button>
        </PortalForm>
      </>
    );
  }
  const redraw = (saving) =>
    act(async () =>
      root.render(
        <parts.PortalToastProvider>
          <parts.PortalConfirmProvider>
            <Sample saving={saving} />
          </parts.PortalConfirmProvider>
        </parts.PortalToastProvider>
      )
    );

  test("holds text, ticks and choices, and only while it saves", async () => {
    await show(<Sample saving={false} />);
    expect(open()).toHaveLength(3);
    await redraw(true);
    expect(open()).toEqual([]);
    await redraw(false);
    expect(open()).toHaveLength(3);
    await redraw("typingGoesOn");
    expect(open()).toHaveLength(3);
  });

  test("leaves the focus where somebody put it meanwhile", async () => {
    await show(<Sample saving={false} />);
    act(() => fieldNamed("Name").focus());
    await redraw(true);
    act(() => document.querySelector("#elsewhere").focus());
    await redraw(false);
    expect(document.activeElement.id).toBe("elsewhere");
  });
});

test("the note of a trip takes typing while it saves, and keeps it as still to be saved", async () => {
  let arrives;
  function Note() {
    const [saved, setSaved] = useState("");
    arrives = setSaved;
    const note = parts.useTripNote("jobCards_1", { chosenId: "guide_1", note: saved });
    return <parts.TripNoteForm help="For this trip" note={note} theirs="" />;
  }
  await show(<Note />);
  const field = () => theForm().querySelector("textarea");
  await type(field(), "Meet at gate 4");
  await submit();
  await until(() => saves.length > 0);
  await type(field(), "Meet at gate 4, at noon");
  act(() => arrives("Meet at gate 4"));
  await act(async () => saves[0].resolve(null));
  expect(field().value).toBe("Meet at gate 4, at noon");
  expect(theForm().textContent).toContain("Save the note");
  expect(theForm().textContent).not.toContain("Someone else changed");
});

const PORTAL = import.meta.dir;
const SOURCE = /\.(?:js|jsx|ts|tsx)$/;
/** A group of fields, or a field that is switched off by itself. */
const HOLDS_FIELDS = /^(?:SavingFields|fieldset)$|(?:Input|Select|Textarea)$/;
/** A form that searches saves nothing. */
const NOT_SAVED = new Set(["document-preview/DocumentPreviewHost.tsx", "PortalForm.tsx"]);

/** The elements of a file by name, each with its attributes as they are written. */
function elementsOf(file) {
  const source = ts.createSourceFile(
    file,
    readFileSync(path.join(PORTAL, file), "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  );
  const found = [];
  const visit = (node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const attributes = new Map(
        node.attributes.properties
          .filter(ts.isJsxAttribute)
          .map((one) => [one.name.getText(), one.initializer?.getText() ?? "true"])
      );
      found.push({ attributes, name: node.tagName.getText() });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** Whether a file has a form that would go on taking what its save does not. */
function takesTypingWhileSaving(file) {
  const elements = elementsOf(file);
  const heldInside = elements.some(
    ({ attributes, name }) =>
      (attributes.has("saving") || attributes.has("disabled") || attributes.has("busy")) &&
      HOLDS_FIELDS.test(name)
  );
  return elements.some(({ attributes, name }) => {
    const saving = attributes.get("saving");
    const says = name === "PortalForm" && saving !== undefined && saving !== '"heldInside"';
    return (name === "PortalForm" || name === "form") && !(says || heldInside);
  });
}

test("every form of the portal says what its fields do while it saves", () => {
  const files = readdirSync(PORTAL, { encoding: "utf8", recursive: true }).filter(
    (file) => SOURCE.test(file) && !file.includes(".test.") && !NOT_SAVED.has(file)
  );
  expect(files.filter(takesTypingWhileSaving)).toEqual([]);
});
