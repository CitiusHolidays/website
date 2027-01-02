import { afterEach, beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { JSDOM } from "jsdom";
import { act } from "react";
import { until } from "../../portalTestWaits";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citius.test/portal/operations/trip/1",
});
const nothing = () => undefined;
const PERSON = {
  arrivingEarly: false,
  biometricAppointmentDate: "",
  callingStatus: "Pending",
  cancellation: false,
  contactNo: "",
  domesticTravelRequired: false,
  email: "",
  extensionOfTour: false,
  foodPreference: "Veg",
  fullName: "ASHA RAO",
  gender: "",
  givenName: "ASHA",
  guardianOf: [],
  guardianSheetReferences: [],
  guardians: [],
  guestCompanions: "",
  guestType: "Client",
  hasPassportScan: true,
  hotelAllocation: "",
  id: "travellers_1",
  isMinor: false,
  jobCardId: "jobCards_1",
  notRecordedFields: [],
  parentalConsent: null,
  passportCheckStatus: "pending",
  passportExpiryDate: "2033-06-01",
  paymentType: "Company Paid",
  room: "",
  specialRequests: "",
  surname: "RAO",
  travelBatchId: "",
  travelDate: "",
  travelHub: "",
  visaRequired: true,
  visaStatus: "Not Started",
};
const sent = [];
/** What the server answers to the next commands; null once there are none. */
const answers = [];
let container;
let parts;
let person;
let picture;
let root;
let trips = [];
let visa;
const opened = [];
const PanelOf = {
  look: "LookPanel",
  manager: "TourManagerPanel",
  outside: "ManagerPanel",
  person: "PersonPanel",
};
let assignments;
let profile;
let profiles;
let offer;
const finished = [];

function listed(name) {
  if (name === "crm/ops:listTourManagers") {
    return assignments;
  }
  return name === "crm/externalTourManagerProfiles:list" ? profiles : [];
}

mock.module("convex/react", () => ({
  useAction: (reference) => (args) => {
    const name = getFunctionName(reference);
    if (name.endsWith(":getPicture")) {
      return picture;
    }
    sent.push({ args, name });
    return Promise.resolve({ success: true });
  },
  useConvex: () => ({}),
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useMutation: (reference) => (args) => {
    sent.push({ args, name: getFunctionName(reference) });
    return Promise.resolve(answers.shift() ?? null);
  },
  usePaginatedQuery: (reference) => ({
    loadMore: nothing,
    results: listed(getFunctionName(reference)),
    status: "Exhausted",
  }),
  useQuery: (reference, args) => {
    const name = getFunctionName(reference);
    if (name === "crm/visa:getForTraveller") {
      return args === "skip" ? undefined : visa;
    }
    if (name === "crm/tripSteps:getTrip") {
      return trips;
    }
    if (name === "crm/externalTourManagerProfiles:get") {
      return profile;
    }
    if (name.endsWith(":getPassportChoices")) {
      return args === "skip" ? undefined : offer;
    }
    return name.endsWith(":getListRow") ? person : undefined;
  },
}));

beforeAll(async () => {
  for (const name of Object.getOwnPropertyNames(dom.window)) {
    if (!(name in globalThis) || ["Event", "MouseEvent", "localStorage"].includes(name)) {
      Object.defineProperty(globalThis, name, {
        configurable: true,
        value: dom.window[name],
        writable: true,
      });
    }
  }
  dom.window.matchMedia = () => ({
    addEventListener: nothing,
    matches: false,
    removeEventListener: nothing,
  });
  dom.window.HTMLElement.prototype.scrollIntoView = nothing;
  globalThis.matchMedia = dom.window.matchMedia;
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const loaded = await Promise.all([
    import("react-dom/client"),
    import("../../PortalAccessContext"),
    import("../../PortalConfirmDialog"),
    import("../../PortalToast"),
    import("../operationsContext"),
    import("./LookPanel"),
    import("./ManagerPanel"),
    import("./PersonPanel"),
    import("./TourManagerPanel"),
  ]);
  parts = Object.assign({}, ...loaded);
});
beforeEach(() => {
  sent.length = 0;
  answers.length = 0;
  person = PERSON;
  picture = new Promise(nothing);
  opened.length = 0;
  offer = undefined;
  finished.length = 0;
  trips = [];
  assignments = [
    {
      externalProfileId: "profiles_1",
      id: "tourManagerAssignments_1",
      jobCardId: "jobCards_1",
      name: "Farah Khan",
      notes: "Speaks Gujarati with the group",
      reportingInstructions: "Counter 4 at six",
      travelBatchId: null,
    },
  ];
  profiles = [];
  profile = {
    appAccess: { onboarding: "ready", status: "enabled" },
    canManage: true,
    destinations: ["Bali"],
    email: "farah@citius.test",
    id: "profiles_1",
    name: "Farah Khan",
    phone: "",
  };
  visa = { id: "visaRecords_1", notes: "Bank letter to come" };
  container = document.body.appendChild(document.createElement("div"));
  root = parts.createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const open = ({
  panel = "person",
  canChooseTourManager = true,
  permissions = ["manage:visa"],
  readsPassports = true,
  seesVisas = true,
  runningOut = [],
  thingId = "travellers_1",
  tripsOnShow = [],
  tripSteps = [],
} = {}) => {
  const Panel = parts[PanelOf[panel]];
  return act(async () =>
    root.render(
      <parts.PortalAccessProvider access={{ allowed: true, permissions, roles: ["Operations"] }}>
        <parts.PortalToastProvider>
          <parts.PortalConfirmProvider>
            <parts.OperationsContext
              value={{
                finish: (how) => finished.push(how),
                open: (thing) => opened.push(thing),
                reader: { canChooseTourManager, canEdit: true, readsPassports, seesVisas },
                thing: { key: "person.jobCards_1.travellers_1" },
                today: "2027-01-04",
                trips: tripsOnShow,
              }}
            >
              <Panel
                id={thingId}
                trip={{
                  clientName: "Kapok Traders",
                  destination: "Bali",
                  endDate: "2027-02-05",
                  jobCardId: "jobCards_1",
                  passportsRunningOut: runningOut,
                  startDate: "2027-02-01",
                  steps: tripSteps,
                  travelBatchId: null,
                }}
              />
            </parts.OperationsContext>
          </parts.PortalConfirmProvider>
        </parts.PortalToastProvider>
      </parts.PortalAccessProvider>
    )
  );
};
const button = () =>
  [...container.querySelectorAll("button")].find(
    (one) => one.textContent.trim() === "Delete the passport"
  );
const question = () => document.querySelector('[role="alertdialog"]');

test("A passport on the wrong person can be deleted, after a question that says what goes", async () => {
  await open();
  await act(async () => button().click());
  await until(question);
  for (const words of [
    "Delete the passport of Asha Rao?",
    "The picture, the details read from it and the copy in Google Drive are deleted.",
    "Asha Rao stays on the trip",
    "It cannot be brought back.",
  ]) {
    expect(question().textContent).toContain(words);
  }
  expect(sent).toEqual([]);
  const cancel = [...question().querySelectorAll("button")].find(
    (one) => one.textContent.trim() === "Cancel"
  );
  await act(async () => cancel.click());
  await until(() => !question());
  expect(sent).toEqual([]);
});

test.each([
  ["none waits", []],
  [
    "one waits",
    [{ needs: [{ code: "passports_doubtful", count: 1 }], step: "passports", underWay: [] }],
  ],
])("The question speaks of a waiting passport of the trip: %s", async (_what, tripSteps) => {
  await open({ tripSteps });
  await act(async () => button().click());
  await until(question);
  expect(question().textContent.includes("stays under Passports. Take it off there.")).toBe(
    tripSteps.length > 0
  );
});

test("It is there for whoever could delete a scan before, and only while there is a picture", async () => {
  await open({ permissions: ["view:visa"] });
  expect(button()).toBeUndefined();
  await open({ readsPassports: false });
  expect(button()).toBeUndefined();
  await open();
  expect(button()).toBeDefined();
  person = { ...PERSON, hasPassportScan: false };
  await open();
  expect(button()).toBeUndefined();
});

test("Whoever may read passports downloads the stored scan by its private address", async () => {
  const link = () => container.querySelector("a[download]");
  picture = Promise.resolve({ status: "drive_unavailable" });
  await open();
  await until(link);
  expect(link().textContent.trim()).toBe("Download");
  expect(link().getAttribute("href")).toBe("/api/portal/files/passport/travellers_1");
  await open({ readsPassports: false });
  expect(link()).toBeNull();
  await open();
  expect(link()).not.toBeNull();
  // Only Google Drive has this one, so there is no stored file to give.
  person = { ...PERSON, hasPassportScan: false };
  await open();
  expect(link()).toBeNull();
});

test.each([
  [
    "looksWrong",
    "The passport dates look wrong: it is saved as ending on 1 June 2033. Look at the passport.Correct the dates",
  ],
  ["ended", "This passport has ended, on 1 June 2033. Ask for the new one."],
  [
    "endingSoon",
    "This passport is ending soon, on 1 June 2033. That is less than six months after the trip. Ask the visa desk if they can travel.",
  ],
  [
    "endsBeforeTripOver",
    "This passport is ending soon, on 1 June 2033. That is before the trip is over. Ask for the new one.",
  ],
])("The person says why the day of their passport needs somebody: %s", async (state, words) => {
  await open({ runningOut: [{ fullName: "ASHA RAO", id: "travellers_1", state }] });
  expect(container.querySelector(".ops-doubt").textContent).toBe(words);
  expect(sent).toEqual([]);
  expect(container.querySelector(".ops-doubt button") !== null).toBe(state === "looksWrong");
  if (state === "looksWrong") {
    await pressNamed("Correct the dates");
    expect(opened).toEqual(["expiry.jobCards_1.wrong.travellers_1"]);
  }
});

const OFFER = {
  canNote: false,
  canReplace: false,
  canTakeOff: false,
  isReadable: true,
  noted: null,
  revision: 7,
  state: null,
};
const NOTED = { at: 5, byName: "Ravi Shah", day: "2027-01-04" };
const STATES = [null, "ended", "endingSoon", "endsBeforeTripOver", "looksWrong"];
const BOTH = [true, false];
test("Each press is there exactly where the server says it takes it, whatever the list says", async () => {
  const wrong = [];
  for (const state of STATES) {
    for (const canNote of BOTH) {
      for (const canReplace of BOTH) {
        for (const canTakeOff of state ? [false] : BOTH) {
          const noted = canTakeOff ? NOTED : null;
          // Without a word about the passport there is nothing to press beside it.
          if (!(state || noted) && (canNote || canReplace)) {
            continue;
          }
          offer = { ...OFFER, canNote: canNote && !noted, canReplace, canTakeOff, noted, state };
          // biome-ignore lint/performance/noAwaitInLoops: one look after another.
          await open({
            runningOut: [{ fullName: "ASHA RAO", id: "travellers_1", state: "ended" }],
          });
          const names = buttonNames();
          const shown = ["Visa desk checked", "Type the new passport", "Take it off"].map((name) =>
            names.includes(name)
          );
          const said = [offer.canNote, offer.canReplace, offer.canTakeOff];
          if (String(shown) !== String(said)) {
            wrong.push({ said, shown, state });
          }
        }
      }
    }
  }
  expect(wrong).toEqual([]);
});

test("Visa desk checked: it names the passport on screen, stays on the person and can be undone", async () => {
  offer = { ...OFFER, canNote: true, canReplace: true, state: "endingSoon" };
  await open();
  answers.push({ at: 5, changed: true });
  await pressNamed("Visa desk checked");
  const [said] = finished;
  expect(sent).toEqual([
    {
      args: { revision: 7, travellerId: "travellers_1" },
      name: "crm/passportCheck:noteVisaDeskCheck",
    },
  ]);
  expect(said).toMatchObject({
    message: "The visa desk checked Asha Rao's passport.",
    next: "person.jobCards_1.travellers_1",
  });
  answers.push({ changed: true });
  await act(async () => said.undo());
  expect(sent.at(-1)).toEqual({
    args: { at: 5, travellerId: "travellers_1" },
    name: "crm/passportCheck:removeVisaDeskCheck",
  });
  // A colleague was first: that is not this person's to undo.
  answers.push({ at: 4, changed: false });
  await pressNamed("Visa desk checked");
  expect(finished.at(-1).undo).toBeUndefined();
  await pressNamed("Type the new passport");
  expect(opened).toEqual(["expiry.jobCards_1.new.travellers_1"]);
});

test("Who noted it and on which day stands on the person, and the one on screen is taken off", async () => {
  offer = { ...OFFER, canTakeOff: true, noted: NOTED };
  await open();
  expect(container.textContent).toContain(
    "Visa desk checked, noted by Ravi Shah on 4 January 2027.Take it off"
  );
  expect(container.querySelector(".ops-doubt")).toBeNull();
  answers.push({ changed: true });
  await pressNamed("Take it off");
  expect(sent.at(-1).args).toEqual({ at: 5, travellerId: "travellers_1" });
  await open({ readsPassports: false });
  expect(container.textContent).not.toContain("Ravi Shah");
});

const notesField = () => container.querySelector('textarea[data-field-key="visaNotes"]');
const pressNamed = (words) =>
  act(async () =>
    [...container.querySelectorAll("button")]
      .find((one) => one.textContent.trim() === words)
      .click()
  );
const type = (field, words) =>
  act(() => {
    const { set } = Object.getOwnPropertyDescriptor(
      dom.window.HTMLTextAreaElement.prototype,
      "value"
    );
    set.call(field, words);
    field.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });

test("Notes on a visa are read and changed on the person, over the words that stood there", async () => {
  await open();
  expect(notesField().value).toBe("Bank letter to come");
  await pressNamed("Save");
  expect(sent).toEqual([]);
  await type(notesField(), "Bank letter is here");
  // Somebody else writes meanwhile: what is saved says over which words it was typed.
  visa = { ...visa, notes: "Bank letter late" };
  await open();
  expect(notesField().value).toBe("Bank letter is here");
  const message = "“Notes” is now Bank letter late.";
  answers.push({ changedMeanwhile: { message, now: { notes: "Bank letter late" } } });
  await pressNamed("Save");
  expect(container.textContent).toContain(message);
  expect(notesField().value).toBe("Bank letter is here");
  expect(sent).toEqual([
    {
      args: {
        answersClash: true,
        notes: "Bank letter is here",
        seen: { notes: "Bank letter to come" },
        visaRecordId: "visaRecords_1",
      },
      name: "crm/visa:updateRecord",
    },
  ]);
});

test("Whoever may only look reads the notes, and nobody sees them without visas", async () => {
  await open({ panel: "look" });
  expect(container.textContent).toContain("Visa notesBank letter to come");
  await open({ panel: "look", seesVisas: false });
  expect(container.textContent).not.toContain("Visa notes");
  visa = null;
  await open();
  expect(notesField()).toBeNull();
});

test("Change beside the room opens the group the person is in, and a kind of room is no room", async () => {
  const group = (travelBatchId) => ({
    endDate: "2027-02-05",
    jobCardId: "jobCards_1",
    startDate: "2027-02-01",
    travelBatchId,
  });
  trips = [group("batch_1"), group("batch_2")];
  person = { ...PERSON, hotelAllocation: "Grand Palace Hotel", travelBatchId: "batch_2" };
  await open();
  expect(container.textContent).toContain("No room yet");
  await pressNamed("Change");
  expect(JSON.stringify(opened)).toContain("batch_2");
});

test("The notes on a tour manager's trip are read and changed by whoever chooses them", async () => {
  await open({ panel: "manager" });
  const field = (key) => container.querySelector(`textarea[data-field-key="${key}"]`);
  expect(field("notes").value).toBe("Speaks Gujarati with the group");
  expect(field("reportingInstructions").value).toBe("Counter 4 at six");
  await type(field("notes"), "Knows the hotel");
  await pressNamed("Save the note");
  expect(sent).toEqual([
    {
      args: {
        answersClash: true,
        // Without the note for them, which would send them a bell and an email.
        notes: "Knows the hotel",
        seen: { notes: "Speaks Gujarati with the group" },
        tourManagerId: "tourManagerAssignments_1",
      },
      name: "crm/ops:updateTourManager",
    },
  ]);
  await open({ canChooseTourManager: false, panel: "manager" });
  expect(field("notes")).toBeNull();
});

/** By name. The one without words closes a message that has come up. */
const buttonNames = () =>
  [...container.querySelectorAll("button")]
    .map((one) => one.getAttribute("aria-label") ?? one.textContent.trim())
    .filter(Boolean);

test("A passport that is compared can be opened again, by whoever may compare", async () => {
  person = { ...PERSON, passportCheckStatus: "verified" };
  await open();
  expect(buttonNames()).toContain("Check again");
  await pressNamed("Check again");
  expect(opened).toEqual(["compare.jobCards_1.travellers_1"]);
  await open({ panel: "look" });
  expect(buttonNames()).not.toContain("Check again");
  // Without a passport there is nothing to check.
  person = { ...PERSON, hasPassportScan: false, passportCheckStatus: "none" };
  await open();
  expect(buttonNames()).not.toContain("Check again");
  expect(buttonNames()).not.toContain("Compare");
});

const RELIEF = {
  active: true,
  destinations: [],
  email: "",
  id: "profiles_2",
  name: "Farah Relief",
  phone: "",
};
const AWAY = {
  clientName: "Banyan Mills",
  endDate: "2027-02-08",
  jobCardId: "jobCards_9",
  startDate: "2027-02-04",
  travelBatchId: null,
};
const leading = (id, more) => ({ ...assignments[0], id: `tourManagerAssignments_${id}`, ...more });

test("Everybody who leads a trip shows, each with an own Take off", async () => {
  assignments = [
    ...assignments,
    leading(2, { externalProfileId: "profiles_2", name: "Farah Relief" }),
  ];
  profiles = [{ ...RELIEF, id: "profiles_1", name: "Farah Khan" }, RELIEF];
  await open({ panel: "manager" });
  expect(container.textContent).toContain("Farah Khan and Farah Relief lead this trip");
  expect(buttonNames()).toEqual([
    "Save the note for Farah Khan",
    "Take Farah Khan off",
    "Save the note for Farah Relief",
    "Take Farah Relief off",
  ]);
  await pressNamed("Take Farah Relief off");
  await until(question);
  await act(async () =>
    [...question().querySelectorAll("button")]
      .find((one) => one.textContent.trim() === "Take Farah Relief off")
      .click()
  );
  await until(() => sent.length > 0);
  expect(sent).toEqual([
    { args: { tourManagerId: "tourManagerAssignments_2" }, name: "crm/ops:removeTourManager" },
  ]);
  await open({ canChooseTourManager: false, panel: "manager" });
  expect(container.textContent).toContain("Farah Khan and Farah Relief lead this trip");
  expect(buttonNames()).toEqual([]);
});

test("A second leader can be chosen, also one who leads another trip on those days", async () => {
  assignments = [
    ...assignments,
    leading(9, { externalProfileId: "profiles_2", jobCardId: "jobCards_9", name: "Farah Relief" }),
  ];
  profiles = [{ ...RELIEF, id: "profiles_1", name: "Farah Khan" }, RELIEF];
  await open({ panel: "manager", tripsOnShow: [AWAY] });
  expect(container.textContent).toContain("With Banyan Mills, 4 to 8 Feb");
  expect(buttonNames()).not.toContain("Choose Farah Khan");
  await act(async () =>
    container.querySelector('button[aria-label="Choose Farah Relief"]').click()
  );
  expect(sent).toMatchObject([
    {
      args: { externalProfileId: "profiles_2", jobCardId: "jobCards_1", name: "Farah Relief" },
      name: "crm/ops:createTourManager",
    },
  ]);
  await open({ canChooseTourManager: false, panel: "manager", tripsOnShow: [AWAY] });
  expect(buttonNames()).not.toContain("Choose Farah Relief");
});

test("Whether an outside tour manager can sign in shows to whoever may change it", async () => {
  const outside = { panel: "outside", thingId: "profile.profiles_1" };
  await open(outside);
  expect(container.textContent).toContain("Can sign in to the app");
  profile = { ...profile, canManage: false };
  await open({ ...outside, canChooseTourManager: false });
  expect(container.textContent).toContain("Farah Khan");
  expect(container.textContent).not.toContain("Can sign in to the app");
});

test("Whoever may only look reads the visa appointment, the sex and who answers for a child", async () => {
  visa = { ...visa, appointmentDate: "2027-01-20" };
  person = {
    ...PERSON,
    gender: "Female",
    guardians: [{ fullName: "MEERA RAO", id: "travellers_2" }],
    isMinor: true,
  };
  await open({ panel: "look" });
  expect(container.textContent).toContain("Visa appointment20 January 2027");
  expect(container.textContent).toContain("SexFemale");
  expect(container.textContent).toContain("GuardianMeera Rao");
  await open({ panel: "look", seesVisas: false });
  expect(container.textContent).not.toContain("Visa appointment");
});
