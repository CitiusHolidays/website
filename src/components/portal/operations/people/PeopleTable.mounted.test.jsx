import { afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { until } from "../../portalTestWaits";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citius.test/portal/operations/people",
});
const nothing = () => undefined;
const PART = 100;

/** The server's lists, each a part at a time: `loadMore` only asks, and `deliver` lets it arrive. */
const server = { deletes: [], lists: new Map() };
const personOf = (jobCardId, index, extra = {}) => ({
  callingStatus: index % 2 === 0 ? "Done" : "Pending",
  cancellation: false,
  contactNo: "",
  fullName: `Guest ${jobCardId} ${String(index + 1).padStart(4, "0")}`,
  hotelAllocation: "",
  id: `${jobCardId}-${index + 1}`,
  jobCardId,
  notRecordedFields: [],
  passportCheckStatus: "verified",
  room: "",
  ticketStatus: "",
  travelBatchCode: "",
  travelBatchId: "",
  travelBatchReference: "",
  visaRequired: false,
  ...extra,
});
const tripOf = (jobCardId, travellers) => ({
  clientName: `Client ${jobCardId}`,
  counting: false,
  jobCardId,
  jobCode: jobCardId.toUpperCase(),
  passportsRunningOut: [],
  steps: [],
  travelBatchId: null,
  travellers,
});
function listOf(jobCardIds) {
  const everybody = jobCardIds.flatMap((id) =>
    Array.from({ length: sizes[id] }, (_, index) => personOf(id, index))
  );
  const list = { asked: PART, loads: 0, results: [], status: "LoadingFirstPage" };
  list.loadMore = (count) => {
    list.asked = count;
    list.loads += 1;
    list.status = "LoadingMore";
  };
  list.deliver = () => {
    const readTo = list.results.length + list.asked;
    list.asked = 0;
    list.results = everybody.slice(0, readTo);
    list.status = readTo <= everybody.length ? "CanLoadMore" : "Exhausted";
  };
  return list;
}

let address = "";
let asked = "";
let sizes = {};
let parts;
let container;
let root;
let state;

mock.module("convex/react", () => ({
  useMutation: () => (args) => {
    server.deletes.push(args);
    return Promise.resolve(null);
  },
  usePaginatedQuery: (_reference, args) => {
    asked = args.jobCardIds?.join() ?? JSON.stringify(args);
    if (!server.lists.has(asked)) {
      server.lists.set(asked, listOf(args.jobCardIds ?? Object.keys(sizes)));
    }
    const { loadMore, results, status } = server.lists.get(asked);
    return { loadMore, results, status };
  },
  useQuery: nothing,
}));

mock.module("next/navigation", () => ({
  usePathname: () => "/portal/operations/people",
  useRouter: () => ({ replace: nothing }),
  useSearchParams: () => new URLSearchParams(address),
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
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  globalThis.IntersectionObserver = class {
    observe = nothing;
    disconnect = nothing;
    unobserve = nothing;
  };
  dom.window.matchMedia = () => ({
    addEventListener: nothing,
    matches: false,
    removeEventListener: nothing,
  });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const loaded = await Promise.all([
    import("react-dom/client"),
    import("../../PortalConfirmDialog"),
    import("../../PortalToast"),
    import("../operationsContext"),
    import("../PeoplePage"),
    import("./peopleState"),
  ]);
  parts = Object.assign({}, ...loaded);
});

beforeEach(() => {
  address = "";
  server.deletes.length = 0;
  server.lists.clear();
  container = document.body.appendChild(document.createElement("div"));
  root = parts.createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  parts.changePeopleView("people", { filters: {}, search: "", sort: "" });
});

const render = () =>
  act(async () =>
    root.render(
      <parts.PortalToastProvider>
        <parts.PortalConfirmProvider>
          <parts.OperationsContext value={{ ...state }}>
            <parts.PeoplePage />
          </parts.OperationsContext>
        </parts.PortalConfirmProvider>
      </parts.PortalToastProvider>
    )
  );
function open(next) {
  sizes = { ...sizes, ...next };
  const trips = Object.entries(next).map(([id, count]) => tripOf(id, count));
  state = {
    items: [],
    mine: false,
    more: false,
    open: nothing,
    reader: { canEdit: true, readsPassports: true },
    search: "",
    shown: trips,
    trips,
  };
  return render();
}
const list = () => server.lists.get(asked);
/** The page is drawn while the next part is on its way, and again when that part is here. */
const deliver = async () => {
  await render();
  list().deliver();
  await render();
};
const deliverAll = async () => {
  while (list().asked > 0) {
    // biome-ignore lint/performance/noAwaitInLoops: one part is asked for once the last is here.
    await deliver();
  }
};
const text = () => container.textContent;
const button = (words) =>
  [...document.querySelectorAll("button")].find((one) => one.textContent.trim().startsWith(words));
const press = (words) => act(async () => button(words).click());
const view = (change) => act(async () => parts.changePeopleView("people", change));

describe("A figure of the home page", () => {
  test("lists whom the server counts, with people of a trip that is over, and says for which days", async () => {
    address = "f_show=withoutHotel&from=2026-12-01&to=2026-12-21";
    await open({ now: 2, over: 1 });
    state.trips = state.trips.filter(({ jobCardId }) => jobCardId === "now");
    await deliverAll();
    expect(asked).toContain("withoutHotel");
    expect(text()).toContain("Without a hotel: 3 people, as the home page counts them");
    expect(text()).toContain("1 to 21 Dec");
    expect(text()).toContain("Guest over 0001");
    expect(container.querySelector('a[href="/portal/operations/people"]').textContent).toBe(
      "Show everybody"
    );
  });
});

describe("The people of the trips", () => {
  test("608 people are all read without a press, with the true number from the start", async () => {
    await open({ big: 608 });
    await deliver();
    expect(text()).toContain("608 people");
    expect(text()).toContain("Loading the people");
    expect(button("Choose all")).toBeUndefined();
    await deliverAll();
    expect(list().loads).toBe(6);
    expect(list().results).toHaveLength(608);
    expect(text()).not.toContain("Loading the people");
    expect(button("Choose all").textContent).toBe("Choose all 608");
  });

  test("Over 2,000 people nothing stops, and the last one is found", async () => {
    await open({ huge: 2100 });
    await deliverAll();
    expect(button("Choose all").textContent).toBe("Choose all 2,100");
    await view({ search: "huge 2100" });
    expect(text()).toContain("1 person matches");
    expect(text()).toContain("Guest huge 2100");
  });

  test("A filter chosen while they load says no number until it is the true one", async () => {
    await open({ big: 608 });
    await deliver();
    await view({ filters: { call: "Not called" } });
    expect(text()).toContain("Looking through everybody");
    expect(text()).not.toContain("people match");
    await deliverAll();
    expect(text()).toContain("304 people match");
    expect(button("Choose all").textContent).toBe("Choose all 304");
  });

  test("A trip that joins while they load brings its people, and nobody twice", async () => {
    await open({ one: 230 });
    await deliver();
    const before = list();
    await open({ one: 230, two: 130 });
    before.deliver();
    await deliverAll();
    expect(button("Choose all").textContent).toBe("Choose all 360");
    expect(before.loads).toBe(1);
  });

  test("Choosing all takes everybody the filter leaves, and no one else", async () => {
    await open({ big: 608 });
    await deliverAll();
    await view({ filters: { call: "Not called" } });
    await press("Choose all");
    expect(text()).toContain("304 chosen");
  });

  test("Deleting names whoever is chosen and not in the list on screen", async () => {
    await open({ few: 6 });
    await deliverAll();
    await view({ chosen: new Set(["few-1", "few-2", "few-5"]), search: "0001" });
    expect(text()).toContain("3 chosen, 2 of them not in this list");
    await press("Delete");
    await until(() => document.querySelector('[role="alertdialog"]'));
    const question = document.querySelector('[role="alertdialog"]').textContent;
    expect(question).toContain("Delete 3 people?");
    expect(question).toContain("Not in the list you see now: Guest few 0002, Guest few 0005.");
    expect(server.deletes).toEqual([]);
  });
});
