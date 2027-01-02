import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { getFunctionName } from "convex/server";
import { act, useState } from "react";
import ts from "typescript";
import { prepareStyles } from "@/flows/browser/styles";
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
const GUIDES = ["Kashmir", "Goa"].map((title) => ({
  draft: { intro: "", matches: [], sections: [], title },
  id: `guide-${title}`,
  photo: null,
  published: null,
  trips: 0,
}));
const LOSES_TRIP = ["Made-up Person"];
/** The saves on their way, each answered by the test. */
const saves = [];
let parts;
/** The selectors of the app's own style sheet that draw something paler. */
let faded = [];
let root;

const send = () => () =>
  new Promise((resolve, reject) => {
    saves.push({ reject, resolve });
  });

beforeAll(async () => {
  const styles = JSON.parse(readFileSync(await prepareStyles(process.cwd()), "utf8"));
  // Rules of a hover or of one window size say nothing of a field that waits.
  faded = styles.rules
    .filter(({ conditions, property, value }) => {
      const share = Number.parseFloat(value) / (value.endsWith("%") ? 100 : 1);
      return property === "opacity" && conditions.length === 0 && share > 0 && share < 1;
    })
    .map(({ selector }) => selector);
  mock.module("convex/react", () => ({
    useAction: send,
    useConvex: () => ({ query: nothing }),
    useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
    useMutation: send,
    usePaginatedQuery: () => ({ loadMore: nothing, results: [], status: "Exhausted" }),
    useQueries: () => ({}),
    useQuery: (reference) =>
      getFunctionName(reference) === "crm/destinationGuides:list" ? GUIDES : LOSES_TRIP,
    useQuery_experimental: ({ query }) => ({
      data: getFunctionName(query).endsWith("getLatestScan") ? null : { connection: "connected" },
      status: "success",
    }),
  }));
  const loaded = await Promise.all([
    import("react-dom/client"),
    import("@/components/ui/application-checkbox"),
    import("@/components/ui/application-radio"),
    import("@/components/ui/application-select"),
    import("@/components/ui/application-switch"),
    import("./PortalConfirmDialog"),
    import("./PortalForm"),
    import("./PortalModalForm"),
    import("./PortalPanel"),
    import("./PortalToast"),
    import("./SaveViewDialog"),
    import("./SavingFields"),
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
    import("./travellerApp/parts/destination/ChooseDialog"),
    import("./workspace/operations/PassportCheckForm"),
  ]);
  parts = Object.assign({}, ...loaded);
  parts.OurSelect = loaded[3].Select;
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
/** The fields that wait and do not show it. The browser greys its own ticks and choices. */
const notGrey = () =>
  [
    ...theForm().querySelectorAll(
      'input:not([type="hidden"], [aria-hidden="true"], [type="file"], [type="date"][tabindex="-1"], [type="radio"], [type="checkbox"]), textarea, select, [role="radio"], [role="checkbox"], [role="combobox"]'
    ),
  ]
    .filter(
      (field) => !faded.some((selector) => field.matches(selector) || field.closest(selector))
    )
    .map((field) => field.getAttribute("aria-label") || field.id || field.className);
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
        reading={null}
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
    expect(notGrey()).toEqual([]);
    // A browser takes the focus from a field that is switched off.
    act(() => field.blur());
    await act(async () => saves[0].reject(new Error("The server refused this")));
    await until(() => open().length > 0);
    expect(fieldNamed(label)).toBe(field);
    expect(field.value).toBe(words);
    // `useAnswerInView` leads whoever pressed Save to the reason, where the form shows one.
    const reason = [...document.querySelectorAll('[role="alert"]')].find((one) =>
      one.textContent.includes("The server refused this")
    );
    expect(document.activeElement).toBe(reason ?? field);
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
});

describe("Fields that wait are shown grey", () => {
  test("the choices of a destination page", async () => {
    await show(
      <parts.ChooseDialog
        choosing={{ busy: true, choose: nothing, clear: nothing, problem: null }}
        destination="Kashmir"
        landing={{ current: null }}
        onClose={nothing}
        open
        trip={{ chosenId: null, note: "", suggestedId: "guide-Kashmir" }}
      />
    );
    expect(theForm().querySelectorAll('[role="radio"]')).toHaveLength(2);
    expect(open()).toEqual([]);
    expect(notGrey()).toEqual([]);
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

describe("Controls of ours that are no real inputs", () => {
  /** Each says what it was changed to. */
  function Controls({ changed, saving }) {
    const { Checkbox, OurSelect, Radio, RadioGroup, SavingFields, Switch } = parts;
    return (
      <SavingFields saving={saving}>
        <Checkbox aria-label="tick" checked={false} onCheckedChange={() => changed("tick")} />
        <RadioGroup onValueChange={() => changed("choice")} value="a">
          <Radio aria-label="first" value="a" />
          <Radio aria-label="choice" value="b" />
        </RadioGroup>
        <Switch aria-label="switch" checked={false} onCheckedChange={() => changed("switch")} />
        <OurSelect
          aria-label="list"
          onOpenChange={() => changed("list")}
          onValueChange={nothing}
          options={[{ label: "One", value: "1" }]}
          value="1"
        />
      </SavingFields>
    );
  }
  const click = (node) => {
    for (const name of ["pointerdown", "mousedown", "pointerup", "mouseup"]) {
      node.dispatchEvent(new dom.window.MouseEvent(name, { bubbles: true, cancelable: true }));
    }
    node.click();
  };
  const space = (node) => {
    node.focus();
    for (const name of ["keydown", "keyup"]) {
      node.dispatchEvent(
        new dom.window.KeyboardEvent(name, { bubbles: true, cancelable: true, key: " " })
      );
    }
  };
  async function changedBy(press, saving) {
    const changes = new Set();
    root = parts.createRoot(document.body.appendChild(document.createElement("main")));
    await act(async () =>
      root.render(<Controls changed={(name) => changes.add(name)} saving={saving} />)
    );
    for (const name of ["tick", "choice", "switch", "list"]) {
      // biome-ignore lint/performance/noAwaitInLoops: a person presses one after another.
      await act(async () => press(document.querySelector(`[aria-label="${name}"]`)));
    }
    return changes;
  }

  test.each([
    ["a click", click],
    ["Space", space],
  ])("take nothing by %s while the form saves", async (_name, press) => {
    expect([...(await changedBy(press, true))]).toEqual([]);
    await act(async () => root.unmount());
    document.body.replaceChildren();
    expect((await changedBy(press, false)).size).toBeGreaterThanOrEqual(3);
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
/** A form that searches saves nothing; the other two are the shared parts themselves. */
const NOT_SAVED = new Set([
  "document-preview/DocumentPreviewHost.tsx",
  "PortalForm.tsx",
  "SavingFields.tsx",
]);

/** The elements of a file by name, each with its attributes as they are written. */
function elementsOf(file) {
  const source = ts.createSourceFile(
    file,
    readFileSync(path.resolve(PORTAL, file), "utf8"),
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

/**
 * Whether a file has a form that would go on taking what its save does not. Only `SavingFields` holds
 * our tick boxes and choices; a plain `<fieldset disabled>` leaves them open, also by the keyboard.
 */
function takesTypingWhileSaving(file) {
  const elements = elementsOf(file);
  const named = (...names) => elements.filter(({ name }) => names.includes(name));
  const groups = named("SavingFields").filter(({ attributes }) => attributes.has("saving"));
  const heldInside = named("PortalForm", "form").filter(
    ({ attributes, name }) =>
      name === "form" || [undefined, '"heldInside"'].includes(attributes.get("saving"))
  );
  const isPlain = named("fieldset").some(({ attributes }) => attributes.has("disabled"));
  const neverHolds = named("PortalForm", "SavingFields").some(
    ({ attributes }) => attributes.get("saving") === "{false}"
  );
  return isPlain || neverHolds || groups.length < heldInside.length;
}

test("every form of the portal holds its fields with the shared part while it saves", () => {
  const files = readdirSync(PORTAL, { encoding: "utf8", recursive: true }).filter(
    (file) => SOURCE.test(file) && !file.includes(".test.") && !NOT_SAVED.has(file)
  );
  expect(files.filter(takesTypingWhileSaving)).toEqual([]);
});

const WORD_FIELDS = ["input", "textarea", "Input", "Textarea", "StaffInput", "PortalDateInput"];
/** Each of these holds the fields drawn inside it while it saves. */
const HOLDERS = ["PortalForm", "SavingFields", "PanelForm", "PlanDialog", "SidePanelForm"];
/** Fields that no save holds, with the reason. A new one belongs here only when one of these is true of it. */
const NOT_HELD = {
  "drawn by the forms that hold them": [
    "PortalDateInput.js",
    "PortalModalForm.js",
    "workspace/officeCheckIn/OfficeCheckInParts.tsx",
    "workspace/operations/PassportCheckFields.tsx",
  ],
  "only finds or filters": [
    "PortalCommandPalette.js",
    "PortalDateRangeFilter.js",
    "PortalSearchField.tsx",
    "dashboard/HomeTrendChart.js",
    "document-preview/DocumentPreviewHost.tsx",
    "workspace/officeCheckIn/TeamDayPanel.tsx",
  ],
  "saves by itself as a draft, and saves again what was typed meanwhile": [
    "destinations/GuideFields.tsx",
    "destinations/GuideSections.tsx",
    "destinations/SectionLines.tsx",
    "destinations/VisaFields.tsx",
    "travellerApp/parts/day-plan/DayHead.tsx",
    "travellerApp/parts/day-plan/StopFields.tsx",
  ],
  "takes a file and no words": [
    "destinations/GuidePhotoField.tsx",
    "operations/panels/PassportsPanel.tsx",
    "travellerApp/parts/photo/PhotoPart.tsx",
  ],
};
const SRC = path.join(PORTAL, "../..");
const ENDINGS = ["", ".tsx", ".ts", ".js", ".jsx", "/index.ts", "/index.tsx", "/index.js"];

/** The staff workspace, file by file: what each draws, and which files draw it. */
function staffWorkspace() {
  const files = ["components/portal", "app/portal"].flatMap((folder) =>
    readdirSync(path.join(SRC, folder), { encoding: "utf8", recursive: true })
      .filter((file) => SOURCE.test(file) && !(file.includes(".test.") || NOT_THE_APP.test(file)))
      .map((file) => path.join(SRC, folder, file))
  );
  const known = new Set(files);
  const usedBy = new Map(files.map((file) => [file, []]));
  const draws = new Map();
  for (const file of files) {
    draws.set(file, new Set(elementsOf(file).map(({ name }) => name)));
    for (const [, from] of readFileSync(file, "utf8").matchAll(IMPORTED)) {
      const base = from.startsWith("@/")
        ? path.join(SRC, from.slice(2))
        : path.join(path.dirname(file), from);
      const used = ENDINGS.map((ending) => base + ending).find((one) => known.has(one));
      usedBy.get(used)?.push(file);
    }
  }
  return { draws, files, usedBy };
}
const NOT_THE_APP = /TestHarness|TestPage|TestWaits|Cases\./;
const IMPORTED = /(?:from|import\()\s*["']((?:@\/|\.)[^"']+)["']/g;

test("every field for words in the staff workspace stands in something that holds it while it saves", () => {
  const { draws, files, usedBy } = staffWorkspace();
  const drawsAny = (file, names) => names.some((name) => draws.get(file).has(name));
  /** Whether a page can show this file without a holder around it or in it. */
  const isLoose = (field) => {
    const seen = new Set([field]);
    for (const file of seen) {
      if (!drawsAny(file, HOLDERS)) {
        const users = usedBy.get(file);
        if (users.length === 0) {
          return true;
        }
        for (const user of users) {
          seen.add(user);
        }
      }
    }
    return false;
  };
  const loose = files.filter((file) => drawsAny(file, WORD_FIELDS) && isLoose(file));
  expect(loose.map((file) => path.relative(PORTAL, file)).sort()).toEqual(
    Object.values(NOT_HELD).flat().sort()
  );
});
