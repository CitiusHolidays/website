import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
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

mock.module("next/navigation", () => ({
  usePathname: () => "/portal/operations/todo",
  useRouter: () => ({ push: nothing }),
  useSearchParams: () => new URLSearchParams(useSyncExternalStore(watch, () => location.search)),
}));
mock.module("convex/react", () => ({
  useAction: () => nothing,
  useConvex: () => ({}),
  useMutation: () => async () => null,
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
});
afterAll(() => dom.window.close());

async function open(address = "", page = "todo") {
  history.replaceState(null, "", `${PAGE}${address}`);
  root = parts.createRoot(document.body.appendChild(document.createElement("div")));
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
  expect(location.search).toBe("?thing=person.dubai.wrong3");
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
