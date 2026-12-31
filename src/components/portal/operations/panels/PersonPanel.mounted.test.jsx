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
let container;
let parts;
let person;
let picture;
let root;
let trips = [];
let visa;
const opened = [];
const PanelOf = { look: "LookPanel", manager: "TourManagerPanel", person: "PersonPanel" };
let assignment;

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
    return Promise.resolve(null);
  },
  usePaginatedQuery: (reference) => ({
    loadMore: nothing,
    results: getFunctionName(reference) === "crm/ops:listTourManagers" ? [assignment] : [],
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
    import("./PersonPanel"),
    import("./TourManagerPanel"),
  ]);
  parts = Object.assign({}, ...loaded);
});
beforeEach(() => {
  sent.length = 0;
  person = PERSON;
  picture = new Promise(nothing);
  opened.length = 0;
  trips = [];
  assignment = {
    id: "tourManagerAssignments_1",
    jobCardId: "jobCards_1",
    name: "Farah Khan",
    notes: "Speaks Gujarati with the group",
    reportingInstructions: "Counter 4 at six",
    travelBatchId: null,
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
} = {}) => {
  const Panel = parts[PanelOf[panel]];
  return act(async () =>
    root.render(
      <parts.PortalAccessProvider access={{ allowed: true, permissions, roles: ["Operations"] }}>
        <parts.PortalToastProvider>
          <parts.PortalConfirmProvider>
            <parts.OperationsContext
              value={{
                finish: nothing,
                open: (thing) => opened.push(thing),
                reader: { canChooseTourManager, canEdit: true, readsPassports, seesVisas },
                thing: { key: "person.jobCards_1.travellers_1" },
                today: "2027-01-04",
                trips: [],
              }}
            >
              <Panel
                id="travellers_1"
                trip={{
                  destination: "Bali",
                  jobCardId: "jobCards_1",
                  passportsRunningOut: [],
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
  await pressNamed("Save");
  expect(sent).toEqual([
    {
      args: {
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
