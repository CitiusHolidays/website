import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  setSystemTime,
  test,
} from "bun:test";
import { getFunctionName } from "convex/server";
import { JSDOM } from "jsdom";
import { act, useEffect } from "react";
import { dueSoonPageShown } from "@/lib/portal/dueSoonReads";
import { markPortalNavigationFirstContent } from "@/lib/portal/navigationPerformance";
import { getPermissionsForRoles } from "@/lib/portal/permissions";
import {
  PORTAL_DUE_SOON_SECTION,
  updatePortalNavPreference,
} from "@/lib/portal/portalNavPersistence";
import { queriesFrom } from "../../../test-helpers/queriesFrom";
import { aMoment, until } from "./portalTestWaits";

const DUE_SOON = "crm/navShortcuts:dueSoon";
const MINUTE = 60_000;
const START = new Date("2027-02-01T09:00:00Z");
const noop = () => undefined;

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citius.test/portal/queries",
});

const answerFor = (clientName) => ({
  complete: true,
  gaps: [],
  moreExist: false,
  rows: [
    {
      clientName,
      code: "Q-1",
      date: "2027-02-04",
      destination: "Singapore",
      href: "/portal/queries?open=query&id=q1",
      id: "q1",
      kind: "query",
      overdue: false,
    },
  ],
  sources: ["queries"],
});

/** Reads that stay open. Due soon must never be among them. */
const live = new Set();
/** One-time reads of Due soon: each waits until the test brings or fails it. */
let reads = [];
let pathname = "/portal/queries";
let viewerKey = "";
let viewers = 0;
let hidden = false;
let refuseSaves = false;

const convex = {
  query: (reference, args) => {
    // The menu asks this once as well; it is not about Due soon.
    if (getFunctionName(reference) === "crm/paymentReview:isOpen") {
      return Promise.resolve(false);
    }
    expect(getFunctionName(reference)).toBe(DUE_SOON);
    return new Promise((resolve, reject) => {
      reads.push({ args, bring: (name) => resolve(answerFor(name)), fail: reject });
    });
  },
};

const useQuery = (reference, args) => {
  if (args === "skip") {
    return;
  }
  const name = getFunctionName(reference);
  live.add(name);
  switch (name) {
    case DUE_SOON:
      return answerFor("Live row");
    case "crm/navShortcuts:workState":
      return { byHref: {}, viewerKey };
    case "crm/activity:notificationBellState":
      return { coverage: "complete", notifications: [], unreadCount: 0 };
    case "crm/navShortcuts:list":
      return { jobCards: [], proposals: [], queries: [], tickets: [] };
    default:
      return { canManage: false, canManageAssignments: false, canParticipateWhenClosed: false };
  }
};
mock.module("convex/react", () => ({
  useAction: () => async () => ({}),
  useConvex: () => convex,
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useMutation: () => () =>
    refuseSaves ? Promise.reject(new Error("Refused")) : Promise.resolve({}),
  usePaginatedQuery: () => ({ loadMore: noop, results: [], status: "Exhausted" }),
  useQueries: queriesFrom(useQuery),
  useQuery,
}));
mock.module("next/navigation", () => ({
  usePathname: () => pathname,
  useRouter: () => ({ prefetch: noop, push: noop, replace: noop }),
}));

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  for (const name of [
    "document",
    "HTMLElement",
    "Element",
    "Node",
    "Event",
    "MouseEvent",
    "KeyboardEvent",
    "PointerEvent",
    "localStorage",
  ]) {
    globalThis[name] = dom.window[name];
  }
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  dom.window.matchMedia = (media) => ({
    addEventListener: noop,
    matches: String(media).includes("min-width"),
    media,
    removeEventListener: noop,
  });
  globalThis.matchMedia = dom.window.matchMedia;
  Object.defineProperty(dom.window.document, "visibilityState", {
    configurable: true,
    get: () => (hidden ? "hidden" : "visible"),
  });
});

/** The rows are read the same way open and closed. Most tests here look at them open. */
const leaveDueSoon = (open) =>
  updatePortalNavPreference("expandedSections", new Set(open ? [PORTAL_DUE_SOON_SECTION] : []));

let unmount = noop;
beforeEach(() => {
  leaveDueSoon(true);
  setSystemTime(START);
  live.clear();
  reads = [];
  pathname = "/portal/queries";
  viewers += 1;
  viewerKey = `staff-${viewers}`;
  hidden = false;
  refuseSaves = false;
});
afterEach(() => unmount());
afterAll(() => {
  setSystemTime();
  mock.restore();
  dom.window.close();
});

async function openShell() {
  const [{ createRoot }, { default: PortalShell }, { usePortalWorkspaceMutations }] =
    await Promise.all([
      import("react-dom/client"),
      import("./PortalShell"),
      import("./workspace/usePortalWorkspaceMutations"),
    ]);
  const seen = {};
  const keepSaves = (saves) => {
    seen.saves = saves;
  };
  function Page({ onSaves }) {
    const saves = usePortalWorkspaceMutations();
    useEffect(() => onSaves(saves), [onSaves, saves]);
    return null;
  }
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  let roles = ["Admin"];
  const render = () =>
    act(async () =>
      root.render(
        <PortalShell
          access={{
            allowed: true,
            email: "asha@citius.test",
            permissions: getPermissionsForRoles(roles),
            roles,
          }}
        >
          <Page onSaves={keepSaves} />
        </PortalShell>
      )
    );
  unmount = async () => {
    unmount = noop;
    await act(async () => root.unmount());
    container.remove();
  };
  await render();
  const section = () => container.querySelector('section[aria-label="Due soon"]');
  const press = async (label) => {
    await act(async () => container.querySelector(`button[aria-label="${label}"]`).click());
  };
  return {
    /** The person was away this long, in another tab. */
    comeBackAfter: async (milliseconds) => {
      hidden = true;
      await act(async () => document.dispatchEvent(new Event("visibilitychange")));
      setSystemTime(new Date(Date.now() + milliseconds));
      hidden = false;
      await act(async () => document.dispatchEvent(new Event("visibilitychange")));
      await act(async () => window.dispatchEvent(new Event("focus")));
    },
    hidePanel: () => press("Hide page list"),
    listArrives: (target = "queries") =>
      act(async () => markPortalNavigationFirstContent(target, "row")),
    /** Opens another page; its list is there at once. */
    openPage: async (target) => {
      pathname = `/portal/${target}`;
      await render();
      await act(async () => markPortalNavigationFirstContent(target, "row"));
    },
    render,
    save: (name) => act(async () => seen.saves[name]({}).catch(noop)),
    showPanel: () => press("Show page list"),
    signIn: async (key, nextRoles = roles) => {
      viewerKey = key;
      roles = nextRoles;
      await render();
    },
    text: () => section()?.textContent ?? null,
    toggle: () => act(async () => section().querySelector("button").click()),
  };
}

const bring = (index, name) => act(async () => reads[index].bring(name));
const fail = (index) => act(async () => reads[index].fail(new Error("Offline")));

async function openWithRows(name = "Asha Travels") {
  const shell = await openShell();
  await shell.listArrives();
  await bring(0, name);
  expect(shell.text()).toContain(name);
  return shell;
}

describe("When Due soon is read", () => {
  test("Once, after the page's own list, and never as a live read", async () => {
    const shell = await openShell();
    await aMoment();
    expect(reads).toEqual([]);
    await shell.listArrives("proposals");
    expect(reads).toEqual([]);
    await shell.listArrives();
    expect(reads.map(({ args }) => args)).toEqual([{ referenceDate: "2027-02-01" }]);
    await bring(0, "Asha Travels");
    expect(shell.text()).toContain("Asha Travels");
    await shell.listArrives();
    await shell.render();
    expect(reads).toHaveLength(1);
    expect(live).not.toContain(DUE_SOON);
  });

  test.each(["/portal", "/portal/reports"])(
    "On %s, which has no such list, as soon as its content is there",
    async (address) => {
      pathname = address;
      await openShell();
      await act(async () => dueSoonPageShown("/portal/team"));
      await aMoment();
      expect(reads).toEqual([]);
      await act(async () => dueSoonPageShown(address));
      expect(reads).toHaveLength(1);
      await act(async () => dueSoonPageShown(address));
      expect(reads).toHaveLength(1);
      expect(live).not.toContain(DUE_SOON);
    }
  );

  test("On a page that never says so it is read soon after", async () => {
    pathname = "/portal/team";
    await openShell();
    await aMoment();
    expect(reads).toEqual([]);
    await until(() => reads.length > 0);
    expect(reads).toHaveLength(1);
  });

  test("Not again for another page, nor for closing and opening the menu", async () => {
    const shell = await openWithRows();
    await shell.openPage("job-cards");
    await shell.openPage("finance");
    await shell.hidePanel();
    expect(shell.text()).toBeNull();
    await shell.showPanel();
    expect(shell.text()).toContain("Asha Travels");
    expect(reads).toHaveLength(1);
  });

  test("Again on coming back after five minutes, with the old rows there meanwhile", async () => {
    const shell = await openWithRows();
    await shell.comeBackAfter(4 * MINUTE);
    expect(reads).toHaveLength(1);
    await shell.comeBackAfter(5 * MINUTE);
    expect(reads).toHaveLength(2);
    expect(shell.text()).toContain("Asha Travels");
    await bring(1, "Bela Tours");
    expect(shell.text()).toContain("Bela Tours");
    expect(shell.text()).not.toContain("Asha Travels");
  });

  test("Again on a new day, once somebody is looking", async () => {
    const shell = await openWithRows();
    await shell.hidePanel();
    setSystemTime(new Date("2027-02-02T09:00:00Z"));
    await shell.showPanel();
    expect(reads.map(({ args }) => args.referenceDate)).toEqual(["2027-02-01", "2027-02-02"]);
  });

  test.each([
    "addJobCardCollaborator",
    "applySalesDecision",
    "assignContracting",
    "assignContractingOwner",
    "assignJobCardCreator",
    "assignOperationsOwner",
    "assignQueryTeams",
    "assignQueryTicketing",
    "assignTicketingOwner",
    "createInvoice",
    "createJobCard",
    "createQuery",
    "createTourManager",
    "moveSalesPipelineStageMutation",
    "removeInvoice",
    "removeJobCard",
    "removeJobCardCollaborator",
    "removeQuery",
    "removeTourManager",
    "updateInvoice",
    "updateJobCard",
    "updateJobStatus",
    "updateQuery",
    "updateTourManager",
  ])("Again after %s, and not when it was refused", async (name) => {
    const shell = await openWithRows();
    refuseSaves = true;
    await shell.save(name);
    expect(reads).toHaveLength(1);
    refuseSaves = false;
    await shell.save(name);
    expect(reads).toHaveLength(2);
    expect(shell.text()).toContain("Asha Travels");
  });

  test("Not after a save it cannot show", async () => {
    const shell = await openWithRows();
    await shell.save("createExpense");
    await shell.save("markNotificationRead");
    await shell.save("updateTraveller");
    expect(reads).toHaveLength(1);
  });

  test("Once more when a save lands while a read is on its way", async () => {
    const shell = await openWithRows();
    await shell.save("updateQuery");
    await shell.save("updateQuery");
    expect(reads).toHaveLength(2);
    await bring(1, "Bela Tours");
    expect(reads).toHaveLength(3);
    await bring(2, "Chand Holidays");
    expect(shell.text()).toContain("Chand Holidays");
    expect(reads).toHaveLength(3);
  });
});

describe("Closed, as it starts", () => {
  test("It is read once at the same moment, and opening it reads nothing new", async () => {
    leaveDueSoon(false);
    const shell = await openShell();
    await shell.listArrives();
    expect(reads).toHaveLength(1);
    await bring(0, "Asha Travels");
    expect(shell.text()).toBe("Due soon 1");
    await shell.toggle();
    expect(shell.text()).toContain("Asha Travels");
    await shell.toggle();
    expect(shell.text()).toBe("Due soon 1");
    expect(reads).toHaveLength(1);
  });

  test("It stays as the person left it on the next page and after a new start", async () => {
    leaveDueSoon(false);
    const shell = await openShell();
    await shell.listArrives();
    await bring(0, "Asha Travels");
    await shell.toggle();
    await shell.openPage("finance");
    expect(shell.text()).toContain("Asha Travels");
    expect(JSON.parse(localStorage.getItem("portal-nav-expanded-sections"))).toEqual(["due-soon"]);
    await unmount();
    const again = await openShell();
    expect(again.text()).toContain("Asha Travels");
  });

  test("The answer changes only the words of its row, so nothing below it moves", async () => {
    leaveDueSoon(false);
    const shell = await openShell();
    const partsShown = () =>
      [...document.querySelectorAll('section[aria-label="Due soon"] > *')].map((part) => [
        part.tagName,
        part.className,
      ]);
    const waiting = partsShown();
    expect(waiting).toHaveLength(1);
    await shell.listArrives();
    await bring(0, "Asha Travels");
    expect(partsShown()).toEqual(waiting);
  });
});

describe("A read that fails", () => {
  test("Keeps the old rows and is tried at the next occasion, not at once", async () => {
    const shell = await openWithRows();
    await shell.save("updateQuery");
    await fail(1);
    expect(shell.text()).toContain("Asha Travels");
    await shell.render();
    expect(reads).toHaveLength(2);
    await shell.openPage("finance");
    expect(reads).toHaveLength(3);
    await fail(2);
    await shell.comeBackAfter(MINUTE);
    expect(reads).toHaveLength(4);
    await bring(3, "Bela Tours");
    expect(shell.text()).toContain("Bela Tours");
  });

  test("Says so when there are no rows to keep", async () => {
    const shell = await openShell();
    await shell.listArrives();
    await fail(0);
    expect(shell.text()).toContain("This list could not be completed.");
    expect(shell.text()).not.toContain("Nothing due");
  });
});

describe("Two people on one screen", () => {
  test("The second never sees the first one's rows, not even an answer that comes late", async () => {
    const shell = await openWithRows();
    await shell.save("updateQuery");
    await shell.signIn("staff-second");
    expect(shell.text()).not.toContain("Asha Travels");
    expect(reads).toHaveLength(3);
    await bring(1, "Late for Asha");
    expect(shell.text()).not.toContain("Late for Asha");
    await bring(2, "Second person's client");
    expect(shell.text()).toContain("Second person's client");
  });

  test("Nor after the first one signed out and the menu was built again", async () => {
    await openWithRows();
    await unmount();
    viewerKey = "staff-after-sign-out";
    const shell = await openShell();
    expect(shell.text()).not.toContain("Asha Travels");
    await shell.listArrives();
    expect(shell.text()).not.toContain("Asha Travels");
    await bring(1, "Their own client");
    expect(shell.text()).toContain("Their own client");
  });

  test("One person whose role changed starts again", async () => {
    const shell = await openWithRows();
    await shell.signIn(viewerKey, ["Sales"]);
    expect(shell.text()).not.toContain("Asha Travels");
    expect(reads).toHaveLength(2);
  });
});
