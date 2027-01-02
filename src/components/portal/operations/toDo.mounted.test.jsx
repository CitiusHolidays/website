import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { JSDOM } from "jsdom";
import { act, useSyncExternalStore } from "react";

/** To do as one person from Operations has it open, on the real address and the real rules. */
const PAGE = "https://citius.test/portal/operations/todo";
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: PAGE,
});
const { history, location } = dom.window;
const nothing = () => undefined;
const watchers = new Set();
const tell = () => {
  for (const watcher of [...watchers]) {
    watcher();
  }
};
const watch = (watcher) => {
  watchers.add(watcher);
  return () => watchers.delete(watcher);
};
for (const name of ["pushState", "replaceState"]) {
  const real = history[name].bind(history);
  history[name] = (...move) => {
    real(...move);
    tell();
  };
}
dom.window.addEventListener("popstate", tell);

const PEOPLE = Array.from({ length: 7 }, (_, index) => ({
  fullName: `GUEST ${index + 1}`,
  id: `wrong${index + 1}`,
  state: "looksWrong",
}));
const stepOf = (name, more) => ({
  daysLate: 16,
  done: 0,
  dueDate: "2026-12-19",
  needs: [],
  state: "needs_person",
  step: name,
  total: 608,
  underWay: [],
  ...more,
});
const tripOf = (more) => ({
  batchCode: "",
  batchReference: "",
  canAddPassports: true,
  canReadPassports: true,
  canSetDates: true,
  childrenToSettle: 0,
  clientName: "Dubai group",
  confirmedPax: 608,
  counting: false,
  daysToGo: 14,
  destination: "Dubai",
  emptyGroup: false,
  endDate: "2027-01-23",
  isMine: true,
  isPostponed: false,
  jobCardId: "dubai",
  jobCode: "JC-1",
  operationsOwnerName: "",
  passportsRunningOut: PEOPLE,
  passportsRunningOutTotal: 7,
  startDate: "2027-01-18",
  steps: [
    stepOf("passports", {
      done: 600,
      needs: [{ code: "passport_pictures_to_add", count: 600 }],
    }),
  ],
  travelBatchId: null,
  travellers: 608,
  trip: null,
  visasOnArrival: 0,
  withoutPassport: [],
  withoutRoom: [],
  ...more,
});
const ROOMS = [stepOf("rooms", { done: 5, needs: [{ code: "people_without_room", count: 3 }] })];
const NEXT = { passportsRunningOut: [], passportsRunningOutTotal: 0, steps: ROOMS, travellers: 8 };
const TRIPS = [
  tripOf({}),
  tripOf({
    clientName: "Bali dealers",
    daysToGo: 31,
    jobCardId: "bali",
    startDate: "2027-02-04",
    ...NEXT,
  }),
  tripOf({
    clientName: "Quiet trip",
    daysToGo: 5,
    jobCardId: "quiet",
    startDate: "2027-01-09",
    ...NEXT,
    steps: [],
  }),
];
let availability = { isConnected: true, isOn: false };
let roles = ["Operations"];
/** Everybody on the trip, as the server lists them. */
let people = [];
/** The passports the server has: their two dates and revision, and what was sent to save them. */
let passports = {};
const sent = [];
const DOUBT = /colleague|not (?:be )?saved/;
const LOST = "[CONVEX A(crm/x:y)] Connection lost while action was in flight";
const STALE =
  "This passport changed while you were checking it. Open it again and check the new details.";
function openPassport({ travellerId }) {
  if (passports[travellerId]?.isClosed) {
    return Promise.reject(new Error("The server did not answer"));
  }
  const {
    canDecide = true,
    detailsUnreadable = false,
    revision = 1,
    ...fields
  } = passports[travellerId] ?? {};
  const name = travellerId.replace("wrong", "GUEST ");
  return Promise.resolve({
    canDecide,
    detailsUnreadable,
    fields,
    fullName: name,
    revision,
    warnings: [],
  });
}
/** How the line drops: before the save arrives, or after it, with the answer lost. */
let dropsLine = "";
function saveDates(args) {
  sent.push(args);
  if (dropsLine === "before") {
    return Promise.reject(new Error(LOST));
  }
  const saved = passports[args.travellerId];
  if (args.revision !== (saved?.revision ?? 1)) {
    return Promise.reject(new ConvexError(STALE));
  }
  const { expiryDate, issueDate, revision, travellerId } = args;
  passports[travellerId] = { expiryDate, issueDate, revision: revision + 1 };
  // The list follows, as it does on the live connection.
  const [trip] = TRIPS;
  trip.passportsRunningOut = trip.passportsRunningOut.filter(({ id }) => id !== travellerId);
  if (expiryDate < "2027-01-04") {
    trip.passportsRunningOut.push({ fullName: "GUEST 1", id: travellerId, state: "ended" });
  }
  if (dropsLine === "after") {
    return Promise.reject(new Error(LOST));
  }
  return Promise.resolve({ revision: revision + 1 });
}
/** What the server says of one passport, whoever the list names: fifty at most. */
let serverStates = {};
function offerOf(travellerId) {
  const listed = TRIPS.flatMap((trip) => trip.passportsRunningOut).find(
    ({ id }) => id === travellerId
  );
  const state = serverStates[travellerId] ?? listed?.state ?? null;
  const canReplace = state !== null && state !== "looksWrong";
  const { isReadable = true } = passports[travellerId] ?? {};
  return {
    canNote: false,
    canReplace: canReplace && isReadable,
    canTakeOff: false,
    isReadable,
    noted: null,
    revision: 1,
    state,
  };
}
/** What the server answers to a new passport by itself, instead of saving it. */
let refusal = null;
function saveNew(args) {
  sent.push(args);
  if (refusal) {
    return refusal();
  }
  if (dropsLine === "before") {
    return Promise.reject(new Error(LOST));
  }
  const { expiryDate, issueDate, number, revision, travellerId } = args;
  if (revision !== (passports[travellerId]?.revision ?? 1)) {
    return Promise.reject(new ConvexError(STALE));
  }
  passports[travellerId] = { expiryDate, issueDate, number, revision: revision + 1 };
  return dropsLine === "after"
    ? Promise.reject(new Error(LOST))
    : Promise.resolve({ revision: revision + 1 });
}
const ACTIONS = {
  // No picture comes back in these tests.
  getPicture: () => new Promise(nothing),
  saveNewPassport: saveNew,
  savePassportDates: (args) => (refusal ? refusal() : saveDates(args)),
};

mock.module("next/navigation", () => ({
  usePathname: () => "/portal/operations/todo",
  useRouter: () => ({ push: nothing }),
  useSearchParams: () => new URLSearchParams(useSyncExternalStore(watch, () => location.search)),
}));
mock.module("convex/react", () => ({
  useAction: (action) => ACTIONS[getFunctionName(action).split(":")[1]] ?? nothing,
  useConvex: () => ({}),
  useMutation: (mutation) =>
    getFunctionName(mutation).endsWith(":openPassportCheck") ? openPassport : async () => null,
  usePaginatedQuery: (query) => ({
    loadMore: nothing,
    results: getFunctionName(query) === "crm/travellers:listPage" ? people : [],
    status: "Exhausted",
  }),
  useQuery: (query, args) => {
    if (args === "skip") {
      return;
    }
    switch (getFunctionName(query)) {
      case "crm/tripSteps:listTrips":
        return { more: false, trips: TRIPS };
      case "crm/passportCheck:getPassportChoices":
        return offerOf(args.travellerId);
      case "crm/travellers:getListRow":
        return people.find(({ id }) => id === args.travellerId) ?? null;
      case "crm/tripPassports:getAvailability":
        return availability;
      default:
        return;
    }
  },
}));
mock.module("@/components/portal/PortalNavigationPalette", () => ({
  default: ({ children }) => children,
}));
mock.module("@/components/portal/workspace/usePortalReferenceClock", () => ({
  useActiveIndiaReferenceDate: () => "2027-01-04",
}));

let parts;
let root;
beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  for (const name of [
    "window",
    "document",
    "history",
    "localStorage",
    "HTMLElement",
    "HTMLInputElement",
    "Element",
    "Node",
    "Event",
    "KeyboardEvent",
    "MouseEvent",
    "MutationObserver",
  ]) {
    globalThis[name] = name === "window" ? dom.window : dom.window[name];
  }
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: dom.window.navigator,
  });
  globalThis.getComputedStyle = dom.window.getComputedStyle;
  globalThis.requestAnimationFrame = dom.window.requestAnimationFrame;
  globalThis.cancelAnimationFrame = dom.window.cancelAnimationFrame;
  globalThis.PointerEvent = dom.window.PointerEvent ?? dom.window.MouseEvent;
  dom.window.matchMedia = () => ({
    addEventListener: nothing,
    matches: false,
    removeEventListener: nothing,
  });
  globalThis.IntersectionObserver = class {
    disconnect = nothing;
    observe = nothing;
    unobserve = nothing;
  };
  const [client, access, toast, confirm, provider, pages] = await Promise.all([
    import("react-dom/client"),
    import("@/components/portal/PortalAccessContext"),
    import("@/components/portal/PortalToast"),
    import("@/components/portal/PortalConfirmDialog"),
    import("./OperationsProvider"),
    import("./OperationsPages"),
  ]);
  const { getPermissionsForRoles } = await import("@/lib/portal/permissions");
  parts = {
    ...client,
    ...access,
    ...toast,
    ...confirm,
    ...provider,
    ...pages,
    getPermissionsForRoles,
  };
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  availability = { isConnected: true, isOn: false };
  roles = ["Operations"];
  people = [];
  passports = {};
  sent.length = 0;
  dropsLine = "";
  refusal = null;
  serverStates = {};
  TRIPS[0].passportsRunningOut = PEOPLE;
});
afterAll(() => dom.window.close());

async function open(address = "", page = "todo") {
  history.replaceState(null, "", `${PAGE}${address}`);
  root = parts.createRoot(document.body.appendChild(document.createElement("main")));
  const access = {
    allowed: true,
    permissions: parts.getPermissionsForRoles(roles),
    roles,
    staffId: "s",
  };
  await act(async () =>
    root.render(
      <parts.PortalAccessProvider access={access}>
        <parts.PortalToastProvider>
          <parts.PortalConfirmProvider>
            <parts.OperationsProvider>
              <parts.OperationsArea page={page} />
            </parts.OperationsProvider>
          </parts.PortalConfirmProvider>
        </parts.PortalToastProvider>
      </parts.PortalAccessProvider>
    )
  );
}
const all = (selector) => [...document.querySelectorAll(selector)];
const words = (selector) => all(selector).map((part) => part.textContent.trim());
const isOneTrip = () => document.querySelector(".ops-duo").hasAttribute("data-chosen");
const press = async (name) => {
  const button = all("button").find(
    (one) => one.textContent.trim() === name || one.textContent.startsWith(name)
  );
  button.focus();
  await act(async () => button.click());
  // The browser answers a step back in its own time.
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
};

test("one line for each trip, the steps of the first in order, and one filled button", async () => {
  await open();
  expect(words("h1")).toEqual(["2 trips need you"]);
  expect(words(".ops-todo-row")).toEqual([
    "Dubai groupLeaves in 14 days, 15 to sort out today",
    "Bali dealersLeaves in 31 days, 3 to sort out today",
    "Quiet tripLeaves in 5 days, nothing to do",
  ]);
  expect(words(".ops-todo-name")).toEqual(["Dubai group"]);
  expect(words(".ops-todo-part")).toEqual(["Do these today, in this order", "This can wait"]);
  expect(words(".ops-todo-title")).toEqual([
    "7 passport dates look wrong",
    "8 people have no passport details",
    "600 people have no passport picture",
  ]);
  expect(words(".ops-todo-steps .portal-primary-btn")).toEqual(["Check the 7 dates"]);
  expect(words(".ops-switch a")[0]).toBe("To do 2");
});

test("a line for many people opens the list of them, and each opens the person", async () => {
  await open();
  await press("Check the 7 dates");
  expect(location.search).toBe("?thing=expiry.dubai.wrong");
  expect(words('[aria-label="People"] li')).toHaveLength(7);
  await press("Guest 3");
  expect(location.search).toBe("?thing=expiry.dubai.wrong.wrong3");
});

const WRONG = { expiryDate: "1933-04-18", issueDate: "2023-04-19" };
const dialog = () => document.querySelector('[role="dialog"]');
const field = (name) => dialog().querySelector(`[data-field-key="${name}"]`);
const wait = (time = 20) => act(async () => new Promise((resolve) => setTimeout(resolve, time)));
/** Types into the field that has the keyboard, and presses Enter there. */
async function typeAndEnter(day, name = "expiryDate") {
  const input = field(name);
  act(() => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set.call(
      input,
      day
    );
    input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
  await act(async () =>
    input.dispatchEvent(
      new dom.window.KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Enter" })
    )
  );
  await wait();
}

test("two dates and one button: Enter saves, and the next person is one press away", async () => {
  passports = { wrong1: WRONG, wrong2: WRONG };
  await open("?thing=expiry.dubai.wrong.wrong1");
  await wait();
  expect([...dialog().querySelectorAll("[data-field-key]")].map((one) => one.value)).toEqual([
    "19/04/2023",
    "18/04/1933",
  ]);
  expect(words('[role="dialog"] .portal-primary-btn')).toEqual(["Save the dates"]);
  expect(document.activeElement).toBe(field("expiryDate"));
  await typeAndEnter("18/04/2033");
  expect(sent).toEqual([
    { expiryDate: "2033-04-18", issueDate: "2023-04-19", revision: 1, travellerId: "wrong1" },
  ]);
  expect(dialog().textContent).toContain(
    "Guest 1 is saved.The passport ends on 18 April 2033.6 left."
  );
  expect(all('[role="dialog"] .portal-primary-btn')).toEqual([]);
  expect(document.activeElement.textContent).toBe("Next: Guest 2");
  await act(async () => document.activeElement.click());
  await wait();
  expect(location.search).toBe("?thing=expiry.dubai.wrong.wrong2");
  expect(document.activeElement).toBe(field("expiryDate"));
});

test("after the last one it says that none is left", async () => {
  passports = { wrong7: WRONG };
  TRIPS[0].passportsRunningOut = PEOPLE.slice(-1);
  await open("?thing=expiry.dubai.wrong.wrong7");
  await wait();
  await typeAndEnter("18/04/2033");
  expect(dialog().textContent).toContain("No passport dates look wrong any more.");
  expect(document.activeElement.textContent).toBe("Back to the trip");
  await act(async () => document.activeElement.click());
  await wait(60);
  expect(dialog()).toBeNull();
  // The first step that is left, so that the keyboard goes on from there.
  expect(document.activeElement.textContent).toBe("See the 8 people");
});

test("a true date that has passed is not the end of it, and the words say so", async () => {
  passports = { wrong1: { expiryDate: "1926-04-18", issueDate: "2016-04-19" } };
  await open("?thing=expiry.dubai.wrong.wrong1");
  await wait();
  await typeAndEnter("18/04/2026");
  expect(dialog().textContent).toContain(
    "Guest 1 is saved.The passport ended on 18 April 2026. Nobody can travel on it any more. Ask for the new passport.6 left."
  );
});

test("the line drops after the save: it says that it is saved, and goes on", async () => {
  passports = { wrong1: WRONG };
  await open("?thing=expiry.dubai.wrong.wrong1");
  await wait();
  dropsLine = "after";
  await typeAndEnter("18/04/2033");
  expect(dialog().textContent).toContain("Guest 1 is saved.The passport ends on 18 April 2033.");
  expect(dialog().textContent).not.toMatch(DOUBT);
  expect(document.activeElement.textContent).toBe("Next: Guest 2");
});

test("the line drops before the save: it says that it may not be saved yet, and keeps what was typed", async () => {
  passports = { wrong1: WRONG };
  await open("?thing=expiry.dubai.wrong.wrong1");
  await wait();
  dropsLine = "before";
  await typeAndEnter("18/04/2033");
  expect(dialog().textContent).toContain("These dates may not be saved yet.");
  expect(field("expiryDate").value).toBe("18/04/2033");
});

test("where nobody can know whether it was saved, it does not claim that it was not", async () => {
  passports = { wrong1: WRONG };
  await open("?thing=expiry.dubai.wrong.wrong1");
  await wait();
  dropsLine = "before";
  passports.wrong1 = { ...WRONG, isClosed: true };
  await typeAndEnter("18/04/2033");
  expect(dialog().textContent).toContain("Nobody can say yet whether these dates were saved.");
  expect(dialog().textContent).not.toContain("not saved");
});

test("a colleague who typed the very same dates is no clash", async () => {
  passports = { wrong1: WRONG };
  await open("?thing=expiry.dubai.wrong.wrong1");
  await wait();
  passports.wrong1 = { expiryDate: "2033-04-18", issueDate: "2023-04-19", revision: 2 };
  await typeAndEnter("18/04/2033");
  expect(dialog().textContent).toContain("Guest 1 is saved.");
});

test("a passport that ends has no two dates to type: a new one has a new number", async () => {
  const [, trip] = TRIPS;
  const states = ["ended", "endingSoon"];
  trip.passportsRunningOut = states.map((state) => ({ fullName: state, id: state, state }));
  await open("?thing=expiry.bali.ending.ended");
  await wait();
  expect(words('[aria-label="People"] li button')).toEqual(["ended", "endingSoon"]);
  expect(dialog().querySelector("[data-field-key]")).toBeNull();
  await press("endingSoon");
  trip.passportsRunningOut = [];
  expect(location.search).toBe("?thing=person.bali.endingSoon");
});

test.each([
  ["18/04/1934", "expiryDate", "This is still more than twenty years ago."],
  ["18/04/2023", "expiryDate", "must end after its issue date"],
  ["19/04/2031", "issueDate", "cannot be in the future"],
  ["31/02/2031", "expiryDate", "real date"],
])("%s as %s is not sent, and the field says why", async (day, name, why) => {
  passports = { wrong1: WRONG };
  await open("?thing=expiry.dubai.wrong.wrong1");
  await wait();
  await typeAndEnter(day, name);
  expect(sent).toEqual([]);
  expect(dialog().textContent).toContain(why);
});

test("a colleague in between: the newer dates are shown, what was typed stays, and a person decides", async () => {
  passports = { wrong1: WRONG };
  await open("?thing=expiry.dubai.wrong.wrong1");
  await wait();
  passports.wrong1 = { expiryDate: "2033-04-20", issueDate: "2023-04-21", revision: 2 };
  await typeAndEnter("18/04/2033");
  expect(dialog().querySelector(".ops-doubt").textContent).toContain(
    "Saved now: issued 21 April 2023, ends 20 April 2033."
  );
  expect(field("expiryDate").value).toBe("18/04/2033");
  expect(passports.wrong1.revision).toBe(2);
  await typeAndEnter("18/04/2033");
  expect(passports.wrong1).toMatchObject({ expiryDate: "2033-04-18", revision: 3 });
});

test("the colleague's dates can stay, and it goes on", async () => {
  passports = { wrong1: WRONG };
  await open("?thing=expiry.dubai.wrong.wrong1");
  await wait();
  passports.wrong1 = { expiryDate: "2033-04-20", issueDate: "2023-04-21", revision: 2 };
  await typeAndEnter("18/04/2033");
  await press("Keep theirs");
  expect(sent).toHaveLength(1);
  expect(dialog().textContent).toContain("stay as your colleague saved them.");
  expect(document.activeElement.textContent).toBe("Next: Guest 2");
});

test("newer dates that could not be read are never shown as the old ones", async () => {
  passports = { wrong1: WRONG };
  await open("?thing=expiry.dubai.wrong.wrong1");
  await wait();
  passports.wrong1 = { expiryDate: "2033-04-20", isClosed: true, issueDate: "", revision: 2 };
  await typeAndEnter("18/04/2033");
  expect(dialog().textContent).toContain("could not be read.");
  expect(dialog().textContent).not.toContain("Saved now");
  expect(field("expiryDate").value).toBe("18/04/2033");
});

test.each([
  [{ detailsUnreadable: true }, "Open the whole passport check"],
  [{ revision: 0 }, "Open the whole passport check"],
  [{ ...WRONG, canDecide: false }, "but not change it"],
])("nothing is typed where nothing can be saved: %p", async (passport, why) => {
  passports = { wrong1: passport };
  await open("?thing=expiry.dubai.wrong.wrong1");
  await wait();
  expect(dialog().textContent).toContain(why);
  expect(field("expiryDate")).toBeNull();
});

const NEW = { expiryDate: "01/12/2035", issueDate: "02/12/2025", number: "y7654321" };
const OLD = { expiryDate: "2027-04-01", issueDate: "2017-04-02", number: "Z1234567" };
const fill = (name, text) => {
  const input = field(name);
  act(() => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set.call(
      input,
      text
    );
    input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
};
/** Types a new passport and saves it. */
async function typeNew(typed = NEW) {
  for (const name of ["number", "issueDate", "expiryDate"]) {
    fill(name, typed[name]);
  }
  await press("Save the new passport");
  await wait();
}
async function openNew() {
  passports = { wrong1: { ...OLD } };
  await open("?thing=expiry.dubai.new.wrong1");
  await wait();
}

test("a new passport: three empty fields, saved together, and what comes after is said", async () => {
  await openNew();
  expect([...dialog().querySelectorAll("[data-field-key]")].map((one) => one.value)).toEqual([
    "",
    "",
    "",
  ]);
  expect(document.activeElement).toBe(field("number"));
  expect(dialog().textContent).toContain("the check then asks for the place of issue again");
  await typeNew();
  expect(sent).toEqual([
    {
      expiryDate: "2035-12-01",
      issueDate: "2025-12-02",
      number: "Y7654321",
      overNewer: false,
      revision: 1,
      travellerId: "wrong1",
    },
  ]);
  expect(dialog().textContent).toContain(
    "The new passport of Guest 1 is saved.The passport ends on 1 December 2035."
  );
  expect(dialog().textContent).toContain("is of the old passport");
  // No number stands in the address.
  expect(location.href).not.toContain("7654321");
  await press("Open the person");
  expect(location.search).toBe("?thing=person.dubai.wrong1");
});

test.each([
  [{ number: "" }, "Type the passport number."],
  [{ number: "TBA" }, "5 to 20 letters and digits"],
  [{ number: "z1234567" }, "This number is saved already."],
  [{ issueDate: "" }, "Type the issue date."],
  [{ expiryDate: "01/12/2024" }, "must end after its issue date"],
])("a new passport with %j is not sent, and the field says why", async (change, why) => {
  await openNew();
  await typeNew({ ...NEW, ...change });
  expect(sent).toEqual([]);
  expect(dialog().textContent).toContain(why);
});

test("a colleague in between: both passports stand there, and a person decides", async () => {
  await openNew();
  passports.wrong1 = {
    expiryDate: "2034-01-01",
    issueDate: "2024-01-02",
    number: "X1",
    revision: 2,
  };
  await typeNew();
  expect(dialog().querySelector(".ops-doubt").textContent).toContain(
    "Saved now: number X1, issued 2 January 2024, ends 1 January 2034."
  );
  expect(field("number").value).toBe("y7654321");
  expect(passports.wrong1.number).toBe("X1");
  await press("Save the new passport");
  await wait();
  expect(sent.at(-1)).toMatchObject({ overNewer: true, revision: 2 });
  expect(passports.wrong1).toMatchObject({ number: "Y7654321", revision: 3 });
});

test("Change opens the two dates again with what is saved", async () => {
  passports = { wrong1: WRONG };
  await open("?thing=expiry.dubai.wrong.wrong1");
  await wait();
  await typeAndEnter("18/04/2033");
  await press("Change");
  await wait();
  expect(field("expiryDate").value).toBe("18/04/2033");
  await typeAndEnter("19/04/2033");
  expect(sent.at(-1)).toMatchObject({ expiryDate: "2033-04-19", revision: 2 });
  expect(dialog().textContent).toContain("Guest 1 is saved.The passport ends on 19 April 2033.");
});

const SAME = { expiryDate: "2035-12-01", issueDate: "2025-12-02", number: "Y 765-4321" };
const MIXES = ["Y 765-4321", "X1"].flatMap((number) =>
  ["2035-12-01", "2035-12-09"].map((expiryDate) => [
    `${number === SAME.number ? "the same" : "another"} number, ends ${expiryDate}`,
    { ...SAME, expiryDate, number },
  ])
);
test.each(MIXES)(
  "over a colleague's newer passport, %s: what it says can be done",
  async (_what, theirs) => {
    await openNew();
    passports.wrong1 = { ...theirs, revision: 2 };
    await typeNew();
    if (theirs === MIXES[0][1]) {
      // They typed the very same one.
      expect(dialog().textContent).toContain("The new passport of Guest 1 is saved.");
      return;
    }
    expect(dialog().textContent).toContain("saving puts it in the place of theirs");
    // The line drops once in between. What was read stays read.
    dropsLine = "before";
    await press("Save the new passport");
    await wait();
    dropsLine = "";
    await press("Save the new passport");
    await wait();
    expect(dialog().textContent).toContain("The new passport of Guest 1 is saved.");
    expect(passports.wrong1).toMatchObject({ expiryDate: "2035-12-01", issueDate: "2025-12-02" });
  }
);

test("over a colleague's newer passport, the very same one typed then is said to be saved", async () => {
  await openNew();
  passports.wrong1 = { ...SAME, expiryDate: "2035-12-09", revision: 2 };
  await typeNew();
  const before = sent.length;
  await typeNew({ ...NEW, expiryDate: "09/12/2035" });
  expect(sent).toHaveLength(before);
  expect(dialog().textContent).toContain("This passport is saved already");
});

const OLD_MEANWHILE = { ...OLD, expiryDate: "2028-04-01" };
const NEW_MEANWHILE = { ...SAME, expiryDate: "2035-12-09" };
/** A colleague saves `theirs` while the new passport is typed, which is then shown and not saved over. */
async function typeNewAfter(theirs, revision) {
  passports.wrong1 = { ...theirs, revision };
  await typeNew();
  expect(dialog().textContent).toContain("saving puts it in the place of theirs");
}
async function isRefusedAsOld(typed) {
  const before = sent.length;
  await typeNew({ ...NEW, ...typed, number: "z1234567" });
  expect(dialog().textContent).toContain(
    "This number is saved already. Type the number of the new passport."
  );
  expect(sent).toHaveLength(before);
}
test.each([
  ["kept the old number and changed a date", OLD_MEANWHILE, null],
  ["brought a new number", NEW_MEANWHILE, null],
  ["changed a date, and another brought a new number", OLD_MEANWHILE, NEW_MEANWHILE],
  ["brought a new number, and another put the old one back", NEW_MEANWHILE, OLD_MEANWHILE],
])("a colleague %s: the old number is never the new passport", async (_what, first, second) => {
  await openNew();
  await typeNewAfter(first, 2);
  if (second) {
    await typeNewAfter(second, 3);
  }
  // With the dates of the new passport, and with the very dates that are saved of the old one.
  await isRefusedAsOld({});
  await isRefusedAsOld({ expiryDate: "01/04/2028", issueDate: "02/04/2017" });
  expect(passports.wrong1).toMatchObject(second ?? first);
  await typeNew();
  expect(dialog().textContent).toContain("The new passport of Guest 1 is saved.");
  expect(passports.wrong1).toMatchObject({ expiryDate: "2035-12-01", issueDate: "2025-12-02" });
});

const FIFTY = Array.from({ length: 50 }, (_, index) => ({
  fullName: `EARLY ${index}`,
  id: `early${index}`,
  state: "looksWrong",
}));
const FAR = {
  callingStatus: "Pending",
  cancellation: false,
  fullName: "FAR GUEST",
  guardians: [],
  hasPassportScan: false,
  id: "far",
  isMinor: false,
  lastMinuteDrop: false,
  notRecordedFields: [],
  parentalConsent: null,
  passportCheckStatus: "pending",
  passportExpiryDate: "2027-04-01",
  travelBatchId: "",
  visaRequired: false,
  visaStatus: "Not Required",
};
test.each([
  ["looksWrong", "Correct the dates", "Save the dates"],
  ["ended", "Type the new passport", "Save the new passport"],
  ["endingSoon", "Type the new passport", "Save the new passport"],
  ["endsBeforeTripOver", "Type the new passport", "Save the new passport"],
])(
  "number 51, whom the list does not name, %s: the button reaches its form",
  async (state, button, save) => {
    TRIPS[0].passportsRunningOut = FIFTY;
    people = [FAR];
    serverStates = { far: state };
    passports = { far: { ...WRONG } };
    await open("?thing=person.dubai.far");
    await wait();
    await press(button);
    await wait();
    expect(words('[role="dialog"] .portal-primary-btn')).toEqual([save]);
  }
);

test.each(["ended", "endingSoon", "endsBeforeTripOver", "looksWrong"])(
  "details nobody can read, %s: the person says so and leads to the check",
  async (state) => {
    people = [{ ...FAR, id: "wrong1" }];
    serverStates = { wrong1: state };
    passports = { wrong1: { isReadable: false } };
    await open("?thing=person.dubai.wrong1");
    await wait();
    const said = dialog().querySelector(".ops-doubt");
    expect(said.textContent).toContain("Its saved details cannot be read");
    expect(said.textContent).not.toContain("Ask");
    await press("Open the passport check");
    expect(location.search).toBe("?thing=compare.dubai.wrong1");
  }
);

const UNREADABLE =
  "The saved details of this passport cannot be read. Open the whole passport check and type the details there.";
const SAYS_WHAT_TO_DO =
  /Wait a moment, then save|Correct one of them first|Try again|Open the passport check/;
const CLAIMS_NOT_SAVED = /(?:is|are|was|were) not saved/;
/** Every way a save can end without a clear yes, on both forms. */
const ENDS = {
  "another guest has the number": () => Promise.resolve({ duplicateOf: "RAVI SHAH" }),
  "no answer": () => Promise.reject(new Error(LOST)),
  "no answer, and nothing can be read after": () => {
    passports.wrong1.isClosed = true;
    return Promise.reject(new Error(LOST));
  },
  "saved details nobody can read": () => Promise.reject(new ConvexError(UNREADABLE)),
  "somebody was first, and nothing can be read after": () => {
    passports.wrong1.isClosed = true;
    return Promise.reject(new ConvexError(STALE));
  },
};
const FORMS = {
  new: async () => {
    await openNew();
    return typeNew;
  },
  wrong: async () => {
    passports = { wrong1: { ...WRONG } };
    await open("?thing=expiry.dubai.wrong.wrong1");
    await wait();
    return () => typeAndEnter("18/04/2033");
  },
};
test.each(Object.keys(FORMS).flatMap((form) => Object.keys(ENDS).map((end) => [form, end])))(
  "no dead end and nothing claimed, %s form: %s",
  async (form, end) => {
    const save = await FORMS[form]();
    refusal = ENDS[end];
    await save();
    const said = dialog().textContent;
    expect(said).toMatch(SAYS_WHAT_TO_DO);
    if (end.startsWith("no answer")) {
      // It can still arrive, so nobody is told that it is not saved.
      expect(said).not.toMatch(CLAIMS_NOT_SAVED);
    }
    const isUnreadable = end.startsWith("saved details");
    expect(said.includes("Open the passport check")).toBe(isUnreadable);
    expect(field("expiryDate") === null).toBe(isUnreadable);
    if (!isUnreadable) {
      expect(field("expiryDate").value).toBe(form === "new" ? NEW.expiryDate : "18/04/2033");
    }
  }
);

test.each(["ended", "endingSoon", "endsBeforeTripOver", "gone", "looksWrong"])(
  "an old link to the two dates of somebody whose passport is %s leads somewhere",
  async (state) => {
    passports = { guest: WRONG };
    TRIPS[0].passportsRunningOut =
      state === "gone" ? [] : [{ fullName: "GUEST", id: "guest", state }];
    await open("?thing=expiry.dubai.wrong.guest");
    await wait();
    expect(location.search).toBe(
      state === "looksWrong" ? "?thing=expiry.dubai.wrong.guest" : "?thing=person.dubai.guest"
    );
    expect(field("expiryDate") !== null).toBe(state === "looksWrong");
  }
);

const KINDS =
  "add children compare dates details doubt expiry group hotel passports person rooms sheets tickets tourManager visas bringIn columns filters manager several nonsense";
// Of the trip that is there, those that open with what these made-up answers hold.
const LINKS = [
  ...KINDS.split(" ").map((kind) => [kind, "deleted"]),
  ...["add", "children", "compare", "dates", "expiry", "passports", "nonsense"].map((kind) => [
    kind,
    "dubai",
  ]),
];
test.each(LINKS)(
  "on a phone, closing a link to %s of the trip %s leaves the focus where it can be seen",
  async (kind, trip) => {
    // A phone hides the steps while it shows the trips.
    const { prototype } = dom.window.HTMLElement;
    prototype.checkVisibility = function isSeen() {
      return this.closest(".ops-todo-steps") === null;
    };
    const { focus } = prototype;
    prototype.focus = function onlyWhatIsSeen(...how) {
      if (this.checkVisibility()) {
        focus.apply(this, how);
      }
    };
    try {
      await open(`?thing=${kind}.${trip}`);
      await wait();
      await act(async () => document.querySelector('[aria-label="Close"]').click());
      await wait(60);
      expect(dialog()).toBeNull();
      const { activeElement } = document;
      expect(activeElement).not.toBe(document.body);
      expect(activeElement.closest("main")).not.toBeNull();
      expect(activeElement.closest(".ops-todo-steps")).toBeNull();
    } finally {
      prototype.focus = focus;
      Reflect.deleteProperty(prototype, "checkVisibility");
    }
  }
);

const focused = () => document.activeElement.textContent;
test.each(["the button", "the browser"])(
  "on the way back by %s the keyboard is on the trip that was open",
  async (way) => {
    await open();
    await press("Bali dealers");
    if (way === "the button") {
      await press("Back to the trips");
    } else {
      await act(async () => history.back());
      await wait();
    }
    expect(focused()).toContain("Bali dealers");
  }
);

test("also where that trip needs nobody, and on the heading where it is gone", async () => {
  await open("?trip=quiet");
  await press("Back to the trips");
  expect(focused()).toContain("Quiet trip");
  await act(async () => root.unmount());
  document.body.replaceChildren();
  await open("?trip=deleted");
  await press("Back to the trips");
  expect(focused()).toBe("2 trips need you");
});

test("on a phone the trips come first, then one trip, and there is a way back", async () => {
  await open();
  expect(isOneTrip()).toBe(false);
  await press("Bali dealers");
  expect(isOneTrip()).toBe(true);
  expect(words(".ops-todo-name")).toEqual(["Bali dealers"]);
  expect(document.activeElement.className).toBe("ops-todo-trip");
  await press("Back to the trips");
  expect(isOneTrip()).toBe(false);
  expect(location.search).toBe("");
});

test("an old link to a thing opens it, over the steps of its trip", async () => {
  await open("?thing=rooms.bali");
  expect(words(".ops-todo-name")).toEqual(["Bali dealers"]);
  expect(all('[role="dialog"]')).toHaveLength(1);
  await act(async () => document.querySelector('[aria-label="Close"]').click());
  expect(location.search).toBe("");
  expect(words(".ops-todo-name")).toEqual(["Bali dealers"]);
  await press("Back to the trips");
  expect(isOneTrip()).toBe(false);
});

test("the list of passports that end says for each what it is", async () => {
  const states = ["ended", "endsBeforeTripOver", "endingSoon"];
  const [, trip] = TRIPS;
  trip.passportsRunningOut = states.map((state) => ({ fullName: state, id: state, state }));
  await open("?thing=expiry.bali.ending");
  trip.passportsRunningOut = [];
  expect(words('[aria-label="People"] li .ops-small')).toEqual([
    "Has ended",
    "Ends before the trip is over",
    "Ending soon",
  ]);
  expect(document.querySelector('[role="dialog"] .ops-why').textContent).toBe(
    "Ask for a new passport where it has ended or ends before the trip is over. For the others, ask the visa desk if they can travel."
  );
});

const notes = () => words(".ops-notice").join(" ");
test.each(["todo", "trips", "calendar"])(
  "no banner on %s while reading is switched off by choice",
  async (page) => {
    await open("", page);
    expect(words("h1")[0]).toContain("2 trips need you");
    expect(notes()).toBe("");
    expect(document.body.textContent).not.toContain("switched off");
  }
);

test("the banner stays when Google Drive is not connected, for who adds passports only", async () => {
  availability = { isConnected: false, isOn: false };
  await open();
  expect(notes()).toContain("Google Drive is not connected");
  await act(async () => root.unmount());
  document.body.replaceChildren();
  roles = ["Head of Ticketing"];
  await open("", "trips");
  expect(notes()).toBe("");
});

test("where somebody tries to add a picture, a short line says that details are typed", async () => {
  await open("?thing=passports.dubai");
  expect(document.querySelector('[role="dialog"]').textContent).toContain(
    "Automatic reading is switched off, so passport details are typed by hand on the person."
  );
});

test("the passports start with who has no details, then who has no picture", async () => {
  const personOf = (id, passportCheckStatus, more) => ({
    cancellation: false,
    fullName: id,
    id,
    lastMinuteDrop: false,
    passportCheckStatus,
    passportPictureMissing: false,
    travelBatchId: "",
    ...more,
  });
  people = [
    personOf("Anil", "verified"),
    personOf("Bela", "pending", { passportPictureMissing: true }),
    personOf("Chetan", "none"),
    personOf("Divya", "none", { cancellation: true }),
  ];
  await open("?thing=passports.dubai");
  expect(all('[role="dialog"] h4').map((part) => part.textContent)).toEqual([
    "Without passport details",
    "Without a picture",
    "With a picture",
  ]);
  expect(words(".ops-picture b")).toEqual(["Chetan", "Bela", "Anil"]);
});
