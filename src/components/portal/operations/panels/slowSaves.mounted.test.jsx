import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { act } from "react";
import { workbookArrayBufferFromSheets } from "@/lib/portal/workbookAdapter";
import { until } from "../../portalTestWaits";
import { installPortalDom, typeInto } from "../../workspace/officeCheckIn/officeCheckInTestHarness";

// What staff type or choose in a panel of Operations while it saves must not be lost: the panel waits,
// and after a save that failed every word is still there.
const dom = installPortalDom("https://citius.test/portal/operations/trip/1");
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: dom.window.navigator,
});
const nothing = () => undefined;
const never = new Promise(nothing);
const person = (id, fullName, more = {}) => ({
  arrivingEarly: false,
  biometricAppointmentDate: "",
  callingStatus: "Pending",
  cancellation: false,
  contactNo: "",
  domesticTravelRequired: false,
  email: "",
  extensionOfTour: false,
  foodPreference: "Veg",
  fullName,
  gender: "",
  givenName: fullName.split(" ")[0],
  guardianOf: [],
  guardianSheetReferences: [],
  guardians: [],
  guestCompanions: "",
  guestType: "Client",
  hasPassportScan: false,
  hotelAllocation: "",
  id,
  isMinor: false,
  jobCardId: "jobCards_1",
  notRecordedFields: [],
  parentalConsent: null,
  passportCheckStatus: "none",
  passportExpiryDate: "",
  paymentType: "Company Paid",
  room: "",
  specialRequests: "",
  surname: fullName.split(" ")[1],
  travelBatchId: "",
  travelDate: "",
  travelHub: "",
  visaRequired: true,
  visaStatus: "Not Started",
  ...more,
});
const PEOPLE = [
  person("travellers_1", "ASHA RAO"),
  person("travellers_2", "MIRA RAO", { isMinor: true }),
];
const TRIP = {
  canSetDates: true,
  clientName: "Kapok Traders",
  confirmedPax: 2,
  destination: "Bali",
  endDate: "2027-02-05",
  jobCardId: "jobCards_1",
  jobCode: "JC-1",
  passportsRunningOut: [],
  startDate: "2027-02-01",
  steps: [],
  travelBatchId: null,
};
const DOUBTFUL = {
  candidates: [],
  differingFields: [],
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
  givenNames: "ANNA",
  id: "tripPassportFiles_1",
  reason: "The name could not be read well.",
  revision: 1,
  surname: "ERIKSSON",
  travelBatches: [],
  warnings: [],
};
const ROOMS = {
  automatic: true,
  fillOffered: false,
  firstFilling: null,
  groups: [
    {
      extraBeds: 0,
      hasHotel: true,
      roomEach: null,
      rooms: ["Room 1", "Room 2"].map((room, index) => ({
        beds: 2,
        kind: "Twin",
        kindConfirmed: true,
        people: [
          {
            extraBed: false,
            fullName: PEOPLE[index].fullName,
            id: PEOPLE[index].id,
            isMinor: false,
            roomType: "Twin",
            roomTypeConfirmed: true,
          },
        ],
        room,
        toLookAt: false,
      })),
      travelBatchId: null,
      waiting: [],
    },
  ],
  notice: "",
  runs: [],
};
const ANSWERS = {
  "crm/rooms:getTripRooms": ROOMS,
  "crm/travellers:getListRow": PEOPLE[0],
  "crm/tripSteps:getTrip": [TRIP],
  "crm/visa:getForTraveller": { id: "visaRecords_1", notes: "Bank letter to come" },
};
const LISTS = {
  "crm/ops:listTourManagers": [
    {
      externalProfileId: "profiles_1",
      id: "assignments_1",
      jobCardId: "jobCards_1",
      name: "Farah Khan",
      notes: "",
      reportingInstructions: "Counter 4 at six",
      travelBatchId: null,
    },
  ],
  "crm/travellers:listPage": PEOPLE,
};
/** What opens or checks something is answered at once. Every other call is a save the test answers. */
const AT_ONCE = {
  "crm/importActions:previewPassengerImport": ({ rows }) => ({
    groupsNotFound: [],
    groupsOnJobCard: [],
    roomSummary: {},
    rows: rows.map(({ id }, index) => ({
      action: "update",
      check: {},
      differences:
        index === 0
          ? [{ field: "foodPreference", label: "Food", saved: "Veg", seen: "x", sheet: "Jain" }]
          : [],
      id,
      travellerId: PEOPLE[index].id,
      travellerName: PEOPLE[index].fullName,
    })),
  }),
  "crm/tripPassportActions:getPicture": () => never,
  "crm/tripPassports:openWaiting": () => DOUBTFUL,
};
const saves = [];
const sends = (reference) => (args) => {
  const name = getFunctionName(reference);
  const answer = AT_ONCE[name];
  return answer
    ? Promise.resolve(answer(args))
    : new Promise((resolve, reject) => {
        saves.push({ name, reject, resolve });
      });
};
let container;
let parts;
let root;

beforeAll(async () => {
  mock.module("convex/react", () => ({
    useAction: sends,
    useConvex: () => ({}),
    useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
    useMutation: sends,
    usePaginatedQuery: (reference) => ({
      loadMore: nothing,
      results: LISTS[getFunctionName(reference)] ?? [],
      status: "Exhausted",
    }),
    useQuery: (reference, args) =>
      args === "skip" ? undefined : ANSWERS[getFunctionName(reference)],
  }));
  const loaded = await Promise.all([
    import("react-dom/client"),
    import("../../PortalAccessContext"),
    import("../../PortalConfirmDialog"),
    import("../../PortalToast"),
    import("../operationsContext"),
    import("../people/PeoplePanels"),
    import("../people/peopleState"),
    import("./AddPersonPanel"),
    import("./BringInPanel"),
    import("./ChildrenPanel"),
    import("./DatesPanel"),
    import("./DoubtPanel"),
    import("./GroupPanel"),
    import("./HotelPanel"),
    import("./PersonPanel"),
    import("./RoomsPanel"),
    import("./StoppedSheets"),
    import("./TourManagerPanel"),
  ]);
  parts = Object.assign({}, ...loaded);
});
beforeEach(() => {
  container = document.body.appendChild(document.createElement("div"));
  root = parts.createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  saves.length = 0;
  document.body.replaceChildren();
});
afterAll(() => {
  mock.restore();
  dom.window.close();
});

const show = (panel) =>
  act(async () =>
    root.render(
      <parts.PortalAccessProvider
        access={{ allowed: true, permissions: ["manage:visa"], roles: ["Operations"] }}
      >
        <parts.PortalToastProvider>
          <parts.PortalConfirmProvider>
            <parts.OperationsContext
              value={{
                close: nothing,
                finish: nothing,
                open: nothing,
                reader: {
                  canChooseTourManager: true,
                  canEdit: true,
                  readsPassports: true,
                  seesHotels: false,
                  seesRooming: true,
                  seesVisas: true,
                },
                thing: { key: "x" },
                today: "2027-01-04",
                trips: [TRIP],
              }}
            >
              {panel}
            </parts.OperationsContext>
          </parts.PortalConfirmProvider>
        </parts.PortalToastProvider>
      </parts.PortalAccessProvider>
    )
  );
const TAKES =
  'input:not([type="hidden"], [type="file"], [aria-hidden="true"]), textarea, select, [role="checkbox"], [role="combobox"]';
/** What takes a word or a choice from a person now. */
const open = () =>
  [...container.querySelectorAll(TAKES)]
    .filter((one) => !(one.matches(":disabled") || one.getAttribute("aria-disabled") === "true"))
    .map((one) => one.getAttribute("aria-label") || one.id);
const field = (key) =>
  container.querySelector(`input[data-field-key="${key}"], textarea[data-field-key="${key}"]`);
const buttonOf = (words) =>
  [...container.querySelectorAll("button")].find((one) => one.textContent.trim() === words);
const press = (words) => act(async () => buttonOf(words).click());
const lists = () => [...container.querySelectorAll('[role="combobox"]')];
const listOf = (label) =>
  document.getElementById(
    [...container.querySelectorAll("label")].find((one) => one.textContent.startsWith(label))
      .htmlFor
  );
const options = () => [...document.querySelectorAll('[role="option"]')];
/** Opens one of our lists and takes what it says, as a mouse does. */
async function choose(list, words) {
  await act(async () =>
    list.dispatchEvent(new dom.window.MouseEvent("mousedown", { bubbles: true, button: 0 }))
  );
  const option = () => options().find((one) => one.textContent.trim() === words);
  await until(option);
  await act(async () => option().click());
}
const type = (key, text) => act(() => typeInto(dom, field(key), text));

/** Each form: how it opens, what is typed where, and the button that saves it. */
const FORMS = {
  "Add a group": [
    () => <parts.GroupPanel id="new" trip={TRIP} />,
    { confirmedPax: "7", destination: "Ubud" },
    "Save",
  ],
  "Add a hotel": [
    () => <parts.HotelPanel id="new" trip={TRIP} />,
    { name: "Made-up Palace", specialInstructions: "Late dinner" },
    "Save",
  ],
  "Add a person": [
    () => <parts.AddPersonPanel trip={{ ...TRIP }} />,
    { givenName: "RAVI", surname: "SHAH" },
    "Add",
  ],
  "Change a person": [
    () => <parts.PersonPanel id="travellers_1" trip={TRIP} />,
    { specialRequests: "A window seat", visaNotes: "Bank letter is here" },
    "Save",
  ],
  "Change several people": [
    () => <parts.SeveralPanel id="people" />,
    { value: "Mumbai" },
    "Change 2 people",
  ],
  "Settle a doubtful passport": [
    () => <parts.DoubtPanel id="tripPassportFiles_1" pressed trip={TRIP} />,
    { placeOfBirth: "NORTH ZENITH", surname: "ERIKSEN" },
    "Save and add",
  ],
  "The dates of the trip": [
    () => <parts.DatesPanel trip={TRIP} />,
    { travelEndDate: "06/02/2027" },
    "Save the dates",
  ],
  "The note for a tour manager": [
    () => <parts.TourManagerPanel trip={TRIP} />,
    { notes: "Speaks Gujarati", reportingInstructions: "Counter 7 at five" },
    "Save the note",
  ],
  "Who looks after the children": [() => <parts.ChildrenPanel trip={TRIP} />, {}, "Save"],
};
const PREPARED = {
  "Add a person": () => choose(listOf("Sex"), "F (female)"),
  "Change several people": () => choose(listOf("What to change"), "Leaves from"),
  "Who looks after the children": () => choose(listOf("Parent or guardian"), "Asha Rao"),
};

describe("A form of Operations takes nothing while it saves, and keeps what is typed", () => {
  test.each(Object.keys(FORMS))("%s", async (name) => {
    const [panel, words, button] = FORMS[name];
    parts.changePeopleView("people", { chosen: new Set(PEOPLE.map(({ id }) => id)) });
    parts.noteTableLines("people", {
      isWhole: true,
      lines: PEOPLE.map((one) => ({ person: one, trip: TRIP })),
    });
    await show(panel());
    await until(() => open().length > 0);
    await PREPARED[name]?.();
    for (const [key, text] of Object.entries(words)) {
      // biome-ignore lint/performance/noAwaitInLoops: a person types in one field after another.
      await type(key, text);
    }
    await press(button);
    await until(() => saves.length > 0);
    expect(saves).toHaveLength(1);
    expect(open()).toEqual([]);
    await act(async () => saves[0].reject(new Error("The server refused this")));
    await until(() => open().length > 0);
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    for (const [key, text] of Object.entries(words)) {
      expect(field(key).value).toBe(text);
    }
  });

  test("a room gets its kind before the next room can be changed", async () => {
    await show(<parts.RoomsPanel trip={TRIP} />);
    const [first] = lists();
    await choose(first, "Double");
    await until(() => saves.length > 0);
    expect(open()).toEqual([]);
    // A name that is pressed now would be forgotten once the kind is saved.
    expect(buttonOf("Asha Rao").matches(":disabled")).toBe(true);
    await act(async () => saves[0].reject(new Error("The server refused this")));
    await until(() => open().length === 2);
  });
});

test("A passport in doubt whose address names no group asks which one, in words", async () => {
  const groups = ["B01", "B02"].map((label) => ({ id: `travelBatches_${label}`, label }));
  const own = DOUBTFUL.travelBatches;
  DOUBTFUL.travelBatches = groups;
  try {
    await show(<parts.DoubtPanel id="tripPassportFiles_1" pressed trip={TRIP} />);
    await until(() => field("dateOfBirth"));
    expect(container.textContent).not.toContain("new:");
    await act(async () => container.querySelector('button[type="submit"]').click());
    expect(listOf("Whose passport is this?").getAttribute("aria-invalid")).toBe("true");
    expect(saves).toEqual([]);
  } finally {
    DOUBTFUL.travelBatches = own;
  }
});

test("A passport in doubt takes no date with a two-figure year: whoever types it sees the year", async () => {
  await show(<parts.DoubtPanel id="tripPassportFiles_1" pressed trip={TRIP} />);
  await until(() => field("dateOfBirth"));
  for (const key of ["dateOfBirth", "expiryDate"]) {
    // biome-ignore lint/performance/noAwaitInLoops: a person types in one field after another.
    await type(key, "120667");
    await act(async () =>
      field(key).dispatchEvent(new dom.window.FocusEvent("focusout", { bubbles: true }))
    );
  }
  await press("Save and add");
  expect(saves).toEqual([]);
  for (const key of ["dateOfBirth", "expiryDate"]) {
    expect(field(key).value).toBe("12/06/67");
    expect(field(key).getAttribute("aria-invalid")).toBe("true");
  }
  expect(container.textContent).toContain("with all four digits of the year.");
});

test("A sheet that is being saved cannot be put away by another trip, kind or choice", async () => {
  const sheet = await workbookArrayBufferFromSheets({
    Sheet1: [
      ["SURNAME", "GIVEN NAME", "Dealer Name"],
      ["RAO", "ASHA", "Kapok"],
      ["RAO", "MIRA", "Kapok"],
    ],
  });
  await show(<parts.BringInPanel />);
  await choose(lists()[0], "Kapok Traders, JC-1");
  const input = container.querySelector('input[type="file"]');
  Object.defineProperty(input, "files", {
    configurable: true,
    value: [new File([sheet], "people.xlsx")],
  });
  await act(async () =>
    input.dispatchEvent(new dom.window.Event("change", { bubbles: true, cancelable: true }))
  );
  const save = () => buttonOf("Save");
  await until(() => save() && !save().matches(":disabled"));
  const before = open().length;
  // The trip, the kind, and what to do with the food that differs.
  expect(before).toBeGreaterThanOrEqual(3);
  await press("Save");
  await until(() => saves.length > 0);
  expect(saves.map((one) => one.name)).toEqual(["crm/importActions:commitPassengerImport"]);
  expect(open()).toEqual([]);
  expect(buttonOf("Choose another").matches(":disabled")).toBe(true);
  await act(async () => saves[0].reject(new Error("The server refused this")));
  await until(() => open().length === before);
  expect(container.textContent).toContain("people.xlsx");
});

test("A sheet that stopped goes on by itself only where nothing was refused", async () => {
  const sheet = {
    id: "imports_1",
    importKinds: ["visa"],
    isIn: 1,
    refused: 0,
    startedAt: 0,
    startedByName: "",
    state: "stopped",
    total: 3,
  };
  ANSWERS["crm/openImports:listOpenSheets"] = [sheet];
  await show(<parts.StoppedSheets trip={TRIP} />);
  expect(container.textContent).toContain("Choose the same sheet again and it goes on.");
  ANSWERS["crm/openImports:listOpenSheets"] = [{ ...sheet, refused: 1 }];
  await show(<parts.StoppedSheets trip={TRIP} />);
  expect(container.textContent).not.toContain("it goes on");
  expect(container.textContent).toContain(
    "1 row could not be saved, and that has to be put right first. Choose the same sheet again to see why: the reason stands beside the row, in the check or in the report after saving. Put it right, then choose the sheet once more."
  );
});
