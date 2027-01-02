import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { act, lazy, Suspense, useSyncExternalStore } from "react";
import { PortalAccessProvider } from "@/components/portal/PortalAccessContext";
import {
  findButton,
  installPortalDom,
} from "@/components/portal/workspace/officeCheckIn/officeCheckInTestHarness";
import { PORTAL_PERMISSIONS as P, ROLE_PERMISSIONS } from "@/lib/portal/constants";
import { getPermissionsForRoles } from "@/lib/portal/permissions";
import { aMoment, questionIsIn, until } from "../portalTestWaits";
import { canOpenTravellerApp, canReadCustomerInvites } from "./jobCardPageModel";

// Synthetic people and ids only.
const dom = installPortalDom("https://citius.test/portal/job-cards/jc-1");
const noop = () => undefined;
const PAGE = "/portal/job-cards/jc-1";
const JOB = {
  clientName: "Himgiri Cements Stockist Incentive",
  collaboratorStaffIds: [],
  confirmedPax: 40,
  contractingOwnerId: "s-1",
  contractingOwnerName: "Aslam Contractor",
  destination: "Kochi, Kerala",
  id: "jc-1",
  jobCode: "JC/KS/065/26-27",
  lastEditedAt: "2026-11-24T08:00:00.000Z",
  operationsOwnerId: "s-2",
  operationsOwnerName: "Deepa Hegde",
  roomCount: 20,
  status: "In Operations",
  ticketingOwnerId: "s-3",
  ticketingOwnerName: "Priyanka Nair",
  ticketingRequired: true,
  tourManagerName: "Fatima Sheikh",
  travelEndDate: "2036-12-28",
  travelStartDate: "2036-12-24",
  updatedAt: "2026-11-24T08:00:00.000Z",
};
const PAYLOAD = {
  checklistTasks: [
    { _id: "t-1", category: "Hotels", completed: true, dueDate: "", title: "Hotel confirmation" },
    {
      _id: "t-2",
      category: "Flights",
      completed: false,
      dueDate: "2036-12-10",
      title: "Flights and tickets confirmed",
    },
  ],
  commercialFiles: [
    {
      attachmentId: "a-1",
      fileKind: "proposalDoc",
      fileName: "Kochi inclusions.pdf",
      fileSize: 2048,
      sourceId: "p-1",
      sourceLabel: "Proposal P-0113",
      sourceType: "proposal",
    },
  ],
  hotels: [{ id: "h-1" }],
  invoices: [
    { balanceAmount: 0, id: "i-1" },
    { balanceAmount: 500, id: "i-2" },
  ],
  jobCard: JOB,
  proposal: {
    clientName: JOB.clientName,
    itinerarySummary: "4 nights in Kochi and Munnar.",
    proposalCode: "P-0113",
    status: "Accepted",
  },
  query: {
    clientName: JOB.clientName,
    contractingStatus: "Costing sent",
    destination: JOB.destination,
    queryCode: "Q-0248",
    salesStatus: "Order Confirmed",
  },
  rooming: [{ id: "r-1" }],
  tickets: [{ ticketStatus: "Issued" }],
  travellers: [{ passportStatus: "Received" }, { passportStatus: "Pending" }],
  visaRecords: [{ status: "Approved" }],
};
/** What the server leaves of the same card for an external tour manager's login. */
const EXTERNAL_PAYLOAD = {
  ...PAYLOAD,
  checklistTasks: [],
  commercialFiles: [],
  hotels: [],
  invoices: [],
  query: null,
  rooming: [],
};
const INVITES = {
  canInvite: false,
  rows: [
    {
      appAccess: "none",
      fullName: "Synthetic Traveller",
      invite: null,
      inviteBlockedReason: null,
      isMinor: false,
      travellerId: "tr-1",
    },
  ],
};
/** Where the parts of this trip's Traveller app stand. */
const SUMMARY = {
  announcements: { lastSentAt: null, more: false, sent: 0 },
  checklist: { behind: 4, published: true, started: true },
  contacts: { hidden: 1, shown: 5 },
  dayPlan: { draftChanges: 3, drafts: 1, firstDrafts: 0, groupsWithOwnPlan: 0, version: 1 },
  destination: null,
  feedback: { closed: false, opensOn: "2036-12-28" },
  flights: { clashing: 0, groups: 1, without: 0 },
  groups: 1,
  invites: { ready: 3 },
  photo: { groupsWithOwnPhoto: 0, trip: true },
  shownToTravellers: true,
  travelling: 40,
  usingApp: 31,
};
/** What the parts of the Traveller app read, and the Job Card itself does not. */
const APP_READ = /dayPlans|travellerApp|tripPhotos/;
const SUMMARY_READ = "crm/travellerAppParts:summary";
const PILOT = { canManage: false, changedAt: null, changedByName: null, enabled: false };

const server = { access: undefined, calls: [], onCall: noop, payload: PAYLOAD, pilot: PILOT };
/** Every read a page asked for since it was mounted. */
const reads = new Set();
/** The page's reads. Like the server, the invites one refuses instead of answering empty. */
const answers = {
  "crm/fieldSync:listLatestHeadcounts": () => null,
  "crm/jobCards:getAppPilot": () => server.pilot,
  "crm/jobCards:getCommandCenter": () => server.payload,
  "crm/jobCards:hasTripFolder": () => server.hasTripFolder,
  "crm/staff:getMyPortalAccess": () => server.access,
  [SUMMARY_READ]: () => server.summary(),
  "customerTripInvites:listForJobCard": () => {
    const { externalTourManager, permissions } = server.access;
    if (externalTourManager || !permissions.includes(P.VIEW_TRAVELLERS)) {
      throw new ConvexError("FORBIDDEN");
    }
    return INVITES;
  },
};

/** jsdom has no layout, so it leaves this out. */
window.HTMLElement.prototype.scrollIntoView ??= noop;

/** The address as Next's router follows it: the history methods and Back. */
const addressListeners = new Set();
const readSearch = () => window.location.search;
function onAddress(listener) {
  addressListeners.add(listener);
  return () => addressListeners.delete(listener);
}
function announceAddress() {
  for (const listener of addressListeners) {
    listener();
  }
}
window.addEventListener("popstate", announceAddress);
for (const method of ["pushState", "replaceState"]) {
  const change = window.history[method].bind(window.history);
  window.history[method] = (...step) => {
    change(...step);
    announceAddress();
  };
}

mock.module("convex/react", () => ({
  useConvex: () => ({ query: async (reference) => answers[getFunctionName(reference)]?.() }),
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useMutation: (reference) => async (args) => {
    server.calls.push({ args, name: getFunctionName(reference) });
    return await server.onCall();
  },
  usePaginatedQuery: () => ({ loadMore: noop, results: [], status: "Exhausted" }),
  useQueries: () => ({}),
  useQuery: (reference, args) => {
    if (args === "skip") {
      return;
    }
    const name = getFunctionName(reference);
    reads.add(name);
    return answers[name]?.();
  },
}));
mock.module("next/navigation", () => ({
  useRouter: () => ({ prefetch: noop, push: noop, replace: noop }),
  useSearchParams: () => new URLSearchParams(useSyncExternalStore(onAddress, readSearch)),
}));
/** The Job Card's own forms stand in as an output; the Traveller app and its parts load as they are. */
mock.module("next/dynamic", () => ({
  default: (load, { loading: Loading } = {}) => {
    const Part = lazy(async () => {
      const loaded = await load();
      return "default" in loaded ? loaded : { default: loaded };
    });
    return function Loaded(props) {
      return props.request ? (
        <output data-form={props.request.type}>{JSON.stringify(props.request.initial)}</output>
      ) : (
        <Suspense fallback={Loading ? <Loading /> : null}>
          <Part {...props} />
        </Suspense>
      );
    };
  },
}));

let createRoot;
let JobCardCommandCenter;
let PortalConfirmProvider;
let PortalToastProvider;
let unmount = noop;

beforeAll(async () => {
  [
    { createRoot },
    { default: JobCardCommandCenter },
    { PortalConfirmProvider },
    { PortalToastProvider },
  ] = await Promise.all([
    import("react-dom/client"),
    import("./JobCardCommandCenter"),
    import("@/components/portal/PortalConfirmDialog"),
    import("@/components/portal/PortalToast"),
  ]);
});
beforeEach(() => {
  window.history.replaceState(null, "", PAGE);
  reads.clear();
  Object.assign(server, {
    calls: [],
    hasTripFolder: false,
    onCall: noop,
    payload: PAYLOAD,
    pilot: PILOT,
    summary: () => SUMMARY,
  });
});
afterEach(async () => {
  await unmount();
  document.body.replaceChildren();
});
afterAll(() => {
  mock.restore();
  dom.window.close();
});

const pageSays = (text) => () => document.body.textContent.includes(text);

/**
 * Lets the section list's frame and the links' idle work happen inside act. No test waits for it: cut
 * short, it only brings back React's act warnings.
 */
const quietly = () => act(async () => new Promise((resolve) => setTimeout(resolve, 10)));

async function mount(roles, { external = false, job = {}, loading = false } = {}) {
  server.access = {
    allowed: true,
    externalTourManager: external,
    permissions: getPermissionsForRoles(roles),
    roles,
  };
  server.payload = loading ? undefined : { ...server.payload, jobCard: { ...JOB, ...job } };
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <PortalToastProvider>
        <PortalConfirmProvider>
          <PortalAccessProvider access={server.access}>
            <JobCardCommandCenter jobCardId="jc-1" />
          </PortalAccessProvider>
        </PortalConfirmProvider>
      </PortalToastProvider>
    )
  );
  await until(() => loading || container.textContent.includes(JOB.jobCode));
  await quietly();
  unmount = async () => {
    unmount = noop;
    await act(async () => root.unmount());
  };
  return container;
}

const filled = (page) =>
  [...page.querySelectorAll(".portal-primary-btn")].map((node) => node.textContent.trim());
const mainButton = (page) => page.querySelector('[data-testid="portal-record-main-action"]');
const form = (page) => {
  const opened = page.querySelector("[data-form]");
  return opened && [opened.dataset.form, JSON.parse(opened.textContent)];
};
/** Presses it and waits for what it brings. With nothing named, nothing should come of it. */
async function press(node, seen) {
  await act(async () => node.click());
  await (seen ? until(seen) : aMoment());
}
async function moreActions(page) {
  await press(findButton(page, `More actions for ${JOB.jobCode}`), () =>
    document.querySelector('[role="menuitem"]')
  );
  return [...document.querySelectorAll('[role="menuitem"]')].filter(
    (item) => !item.closest('[aria-label="Sections of this Job Card"]')
  );
}
const words = (nodes) => nodes.map((node) => node.textContent.trim());

describe("The one filled button", () => {
  test("Asks for each missing owner in turn, then for the next status", async () => {
    const steps = [
      [
        { contractingOwnerId: "", contractingOwnerName: "", operationsOwnerId: "" },
        "Assign Contracting",
        "assignContractingOwner",
      ],
      [{ operationsOwnerId: "", operationsOwnerName: "" }, "Assign Ops", "assignOperationsOwner"],
      [
        { ticketingOwnerId: "", ticketingOwnerName: "" },
        "Assign Ticketing",
        "assignTicketingOwner",
      ],
    ];
    for (const [job, label, type] of steps) {
      // biome-ignore lint/performance/noAwaitInLoops: each card mounts and unmounts its own page.
      const page = await mount(["Directors"], { job });
      expect(filled(page)).toEqual([label]);
      expect(words(await moreActions(page))).toContain("Move to Ready for Departure");
      await press(mainButton(page), () => Boolean(form(page)));
      expect(form(page)).toEqual([type, { _owners: { "jc-1": "" }, jobCardId: "jc-1" }]);
      expect(server.calls).toEqual([]);
      await unmount();
      document.body.replaceChildren();
    }
    const page = await mount(["Directors"]);
    expect(filled(page)).toEqual(["Move to Ready for Departure"]);
    expect(words(await moreActions(page))).not.toContain("Move to Ready for Departure");
  });

  test("Takes a ready tour on to On Tour and then Closed, and is gone after that", async () => {
    for (const [status, label] of [
      ["Ready for Departure", ["Move to On Tour"]],
      ["On Tour", ["Move to Closed"]],
      ["Closed", []],
    ]) {
      // biome-ignore lint/performance/noAwaitInLoops: each card mounts and unmounts its own page.
      const page = await mount(["Directors"], { job: { status } });
      expect(filled(page)).toEqual(label);
      await unmount();
    }
  });

  test("Closing a tour is asked first, and Cancel leaves it open", async () => {
    const page = await mount(["Directors"], { job: { status: "On Tour" } });
    const dialog = () => document.querySelector('[data-testid="portal-confirm-dialog"]');
    const ask = () => press(mainButton(page), questionIsIn);
    await ask();
    expect(dialog().textContent).toContain("leaves the active tours");
    expect(filled(page)).toEqual(["Move to Closed"]);
    await press(findButton(dialog(), "Cancel"), () => !dialog());
    expect(server.calls).toEqual([]);
    await ask();
    await press(
      document.querySelector('[data-testid="portal-confirm-submit"]'),
      () => server.calls.length > 0
    );
    expect(server.calls).toHaveLength(1);
    expect(JSON.stringify(server.calls)).toContain('"Closed"');
  });

  test("The question before Delete names the Job Card in its title too", async () => {
    const page = await mount(["Directors"]);
    await press((await moreActions(page)).find((item) => item.textContent.trim() === "Delete"));
    const question = () => document.querySelector('[role="alertdialog"]');
    await until(question);
    expect(document.getElementById(question().getAttribute("aria-labelledby")).textContent).toBe(
      "Delete this Job Card?"
    );
    expect(question().textContent).toContain(`Delete ${JOB.jobCode}? This will also delete`);
    expect(question().textContent).not.toContain("Google Drive");
    expect(server.calls).toEqual([]);
  });

  test("The question before Delete names the trip's folder in Google Drive where there is one", async () => {
    server.hasTripFolder = true;
    const page = await mount(["Directors"]);
    await press((await moreActions(page)).find((item) => item.textContent.trim() === "Delete"));
    const question = () => document.querySelector('[role="alertdialog"]');
    await until(question);
    expect(question().textContent).toContain("Google Drive: the trip's folder");
    expect(server.calls).toEqual([]);
  });

  test("A double press sends one request, and the button says it is moving", async () => {
    let finish;
    server.onCall = () =>
      new Promise((resolve) => {
        finish = resolve;
      });
    const page = await mount(["Directors"]);
    const button = mainButton(page);
    await press(button, () => button.textContent === "Moving…");
    await press(button);
    expect(server.calls).toEqual([
      {
        args: { jobCardId: "jc-1", status: "Ready for Departure" },
        name: "crm/jobCards:updateStatus",
      },
    ]);
    expect(button.textContent).toBe("Moving…");
    expect(button.getAttribute("aria-disabled")).toBe("true");
    await act(async () => finish());
    await until(pageSays(`${JOB.jobCode} moved to Ready for Departure.`));
    expect(document.body.textContent).toContain(`${JOB.jobCode} moved to Ready for Departure.`);
  });

  test("A failed move says why and can be tried again", async () => {
    server.onCall = () => Promise.reject(new ConvexError("Only heads can update status"));
    const page = await mount(["Directors"]);
    await press(mainButton(page), pageSays("Only heads can update status"));
    expect(document.body.textContent).toContain("Only heads can update status");
    expect(document.body.textContent).not.toContain("moved to");
    expect(filled(page)).toEqual(["Move to Ready for Departure"]);
    expect(mainButton(page).getAttribute("aria-disabled")).not.toBe("true");
  });
});

describe("What each role is offered", () => {
  const UNOWNED = {
    contractingOwnerId: "",
    contractingOwnerName: "",
    operationsOwnerId: "",
    operationsOwnerName: "",
    ticketingOwnerId: "",
    ticketingOwnerName: "",
  };
  const READS = ["Files", "Copy job card code"];
  const MOVE = "Move to Ready for Departure";
  const offers = [
    [
      "Admin",
      "Assign Contracting",
      [
        ...READS,
        "Edit",
        "Assign Ops",
        "Assign Ticketing",
        "Share",
        "Add Travel Batch",
        MOVE,
        "Delete",
      ],
    ],
    [
      "Operations Head",
      "Assign Contracting",
      [...READS, "Edit", "Assign Ops", "Share", "Add Travel Batch", MOVE, "Delete"],
    ],
    ["Accounts", MOVE, [...READS, "Edit", "Share", "Add Travel Batch", "Delete"]],
    ["Contracting Head", "Assign Contracting", READS],
    ["Head of Ticketing", "Assign Ticketing", READS],
    ["Operations", null, [...READS, "Add Travel Batch"]],
    ["Contracting", null, READS],
    ["Finance", null, READS],
    ["Ticketing", null, READS],
    ["Tour Manager", null, ["Copy job card code"]],
  ];
  for (const [role, main, menu] of offers) {
    test(role, async () => {
      const page = await mount([role], { job: UNOWNED });
      expect(filled(page)).toEqual(main ? [main] : []);
      expect(words(await moreActions(page))).toEqual(menu);
      expect(Boolean(findButton(page, "Edit trip"))).toBe(menu.includes("Edit"));
    });
  }

  test("The page stays up for roles the server does not show the invites to", async () => {
    for (const [role, shown] of [
      ["Finance", false],
      ["Accounts", false],
      ["Contracting", false],
      ["Ticketing", true],
    ]) {
      // biome-ignore lint/performance/noAwaitInLoops: each role mounts and unmounts its own page.
      const page = await mount([role]);
      expect(page.textContent).toContain(JOB.clientName);
      expect(page.textContent.includes("Customer app invites")).toBe(shown);
      await unmount();
    }
  });
});

describe("What a tour manager reads", () => {
  const TRIP = [
    JOB.jobCode,
    JOB.clientName,
    JOB.destination,
    "24/12/2036 – 28/12/2036",
    "40 · 20 rooms",
    JOB.status,
    "P-0113 · Accepted",
    "4 nights in Kochi and Munnar.",
    JOB.contractingOwnerName,
    "Tour manager app pilot",
    "Post-tour feedback",
  ];
  const OFFICE = [
    JOB.operationsOwnerName,
    JOB.ticketingOwnerName,
    JOB.tourManagerName,
    "Edited",
    "Field updates",
    "Passport views",
  ];
  const expectFacts = (page, shown, hidden) => {
    for (const fact of shown) {
      expect(page.textContent).toContain(fact);
    }
    for (const fact of hidden) {
      expect(page.textContent).not.toContain(fact);
    }
  };

  test("Staff: the trip, its work and documents, not who in the office holds it", async () => {
    const page = await mount(["Tour Manager"]);
    expectFacts(
      page,
      [
        ...TRIP,
        "Q-0248 · Sales Order Confirmed · Contracting Costing sent",
        "Kochi inclusions.pdf",
        "2.0 KB",
        "1 / 2 complete",
        "Flights and tickets confirmed",
        "Visas incomplete",
        "Synthetic Traveller",
      ],
      OFFICE
    );
  });

  test("An external login: its trip, and none of the office's commercial facts", async () => {
    server.payload = EXTERNAL_PAYLOAD;
    const page = await mount(["Tour Manager"], { external: true });
    expectFacts(page, TRIP, [
      ...OFFICE,
      "Q-0248",
      "Kochi inclusions.pdf",
      "Flights and tickets confirmed",
      "Customer app invites",
    ]);
    expect(filled(page)).toEqual([]);
  });
});

describe("The Traveller app tab", () => {
  const tab = (page, name) =>
    [...page.querySelectorAll('[role="tab"]')].find((node) => node.textContent === name);
  const openPart = (page) => page.querySelector('[data-testid="traveller-app-part"]');
  const row = (page, part) => page.querySelector(`[data-part="${part}"]`);
  const heading = (page) => page.querySelector("h2")?.textContent;
  const address = () => `${window.location.pathname}${window.location.search}`;
  const goBack = () =>
    act(async () => {
      await new Promise((resolve) => {
        window.addEventListener("popstate", resolve, { once: true });
        window.history.back();
      });
    });

  test.each([
    ["Operations", false, true],
    ["Operations Head", false, true],
    ["Admin", false, true],
    ["Ticketing", false, false],
    ["Sales", false, false],
    ["Finance", false, false],
    ["Tour Manager", true, false],
  ])("%s, external %p: the tab is there: %p", async (role, external, seen) => {
    window.history.replaceState(null, "", `${PAGE}?tab=app&part=contacts`);
    const page = await mount([role], { external });
    expect(words([...page.querySelectorAll('[role="tab"]')])).toEqual(
      seen ? ["Job Card", "Traveller app"] : []
    );
    await until(() => page.querySelector("#job-card-trip") || openPart(page));
    expect(Boolean(openPart(page))).toBe(seen);
    expect(Boolean(page.querySelector("#job-card-trip"))).toBe(!seen);
  });

  test("On a phone the list comes first, then one part at a time, and Back leads out again", async () => {
    const page = await mount(["Operations"]);
    expect(page.querySelector("#job-card-trip")).not.toBeNull();
    await press(tab(page, "Traveller app"), () => row(page, "contacts"));
    expect(address()).toBe(`${PAGE}?tab=app`);
    expect(page.querySelectorAll("[data-part]").length).toBe(9);
    expect(openPart(page)).toBeNull();

    await press(row(page, "contacts"), () => heading(page) === "Contacts");
    expect(address()).toBe(`${PAGE}?tab=app&part=contacts`);
    expect(page.querySelector("[data-part]")).toBeNull();
    expect(page.querySelector('[role="tablist"]').hidden).toBe(true);

    await goBack();
    expect(address()).toBe(`${PAGE}?tab=app`);
    expect(document.activeElement).toBe(row(page, "contacts"));
    await goBack();
    expect(page.querySelector("#job-card-trip")).not.toBeNull();
  });

  const openList = async () => {
    window.history.replaceState(null, "", `${PAGE}?tab=app`);
    const page = await mount(["Operations"]);
    await until(() => row(page, "contacts"));
    return page;
  };
  const seeTrip = (page) => page.querySelector('[data-testid="travellers-see-trip"]');
  const seeTripSwitch = (page) => seeTrip(page).querySelector('[role="switch"]');
  const confirmDialog = () => document.querySelector('[data-testid="portal-confirm-dialog"]');

  test("The list says where each part stands, and only the open list asks for it", async () => {
    const page = await mount(["Operations"]);
    expect(reads.has(SUMMARY_READ)).toBe(false);
    await press(tab(page, "Traveller app"), () => row(page, "contacts"));
    expect(reads.has(SUMMARY_READ)).toBe(true);
    expect(row(page, "day-plan").textContent).toBe("Day planDraft changes 3 things");
    expect(row(page, "checklist").textContent).toBe("Checklist4 travellers behindNeeds attention");
    expect(seeTrip(page).textContent).toContain("31 of 40 use the app");
    // On a phone the switch comes before the list.
    expect(seeTrip(page).compareDocumentPosition(row(page, "day-plan"))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );

    await unmount();
    reads.clear();
    window.history.replaceState(null, "", `${PAGE}?tab=app&part=contacts`);
    const part = await mount(["Operations"]);
    await until(() => openPart(part));
    expect(reads.has(SUMMARY_READ)).toBe(false);
  });

  test("The list stays when its lines are still loading, and when the server keeps them back", async () => {
    server.summary = noop;
    const waiting = await openList();
    expect(row(waiting, "photo").textContent).toBe("Photo");
    await unmount();

    const consoleError = console.error;
    console.error = noop;
    server.summary = () => {
      throw new ConvexError("FORBIDDEN");
    };
    const page = await openList();
    console.error = consoleError;
    expect(page.querySelectorAll("[data-part]")).toHaveLength(9);
    expect(row(page, "checklist").textContent).toBe("Checklist");
    expect(seeTripSwitch(page).getAttribute("aria-checked")).toBe("false");
  });

  test("Turning the switch on is not asked; it starts the pilot once, however often it is pressed", async () => {
    server.pilot = { ...PILOT, canManage: true };
    let finish;
    server.onCall = () =>
      new Promise((resolve) => {
        finish = resolve;
      });
    const page = await openList();
    await press(
      seeTripSwitch(page),
      () => seeTripSwitch(page).getAttribute("aria-checked") === "true"
    );
    await press(seeTripSwitch(page));
    expect(server.calls).toEqual([
      { args: { enabled: true, jobCardId: "jc-1" }, name: "crm/jobCards:setAppPilot" },
    ]);
    expect(seeTripSwitch(page).getAttribute("aria-checked")).toBe("true");
    server.pilot = { ...PILOT, canManage: true, enabled: true };
    await act(async () => finish());
    expect(seeTripSwitch(page).getAttribute("aria-checked")).toBe("true");
  });

  test("Turning it off asks the pilot's question, and names travellers too", async () => {
    server.pilot = { ...PILOT, canManage: true, enabled: true };
    const page = await openList();
    await press(seeTripSwitch(page), questionIsIn);
    expect(server.calls).toEqual([]);
    expect(confirmDialog().textContent).toContain("Stop the pilot for this trip?");
    expect(confirmDialog().textContent).toContain("Travellers no longer see this trip");
    expect(confirmDialog().textContent).toContain("disappears from tour managers' phones at once");
    await press(findButton(confirmDialog(), "Keep it running"), () => !confirmDialog());
    expect(server.calls).toEqual([]);

    await press(seeTripSwitch(page), questionIsIn);
    server.onCall = () => Promise.reject(new ConvexError("FORBIDDEN"));
    await press(
      document.querySelector('[data-testid="portal-confirm-submit"]'),
      pageSays("Only the Operations Head, directors, admins")
    );
    expect(seeTripSwitch(page).getAttribute("aria-checked")).toBe("true");
    server.onCall = noop;
    await press(
      document.querySelector('[data-testid="portal-confirm-submit"]'),
      () => server.calls.length > 1
    );
    expect(server.calls.at(-1)).toEqual({
      args: { enabled: false, jobCardId: "jc-1" },
      name: "crm/jobCards:setAppPilot",
    });
  });

  test("A refused start goes back to off and says who may; others see it but cannot press it", async () => {
    server.pilot = { ...PILOT, canManage: true };
    server.onCall = () => Promise.reject(new ConvexError("FORBIDDEN"));
    const page = await openList();
    await press(seeTripSwitch(page), () => seeTrip(page).querySelector('[role="alert"]'));
    expect(seeTripSwitch(page).getAttribute("aria-checked")).toBe("false");
    expect(seeTrip(page).querySelector('[role="alert"]').textContent).toContain(
      "Only the Operations Head, directors, admins"
    );
    await unmount();

    server.calls = [];
    server.pilot = PILOT;
    const reader = await openList();
    await press(seeTripSwitch(reader));
    expect(server.calls).toEqual([]);
    expect(seeTrip(reader).textContent).toContain("Operations owner can change it");
  });

  test("The step back in a part's head uses Back when the list opened it, and works from a link", async () => {
    window.history.replaceState(null, "", `${PAGE}?tab=app&part=photo&full=1`);
    const page = await mount(["Operations"]);
    await until(() => heading(page) === "Photo");
    const up = [...page.querySelectorAll('[aria-label="Breadcrumb"] a')].at(-1);
    expect([up.textContent, up.getAttribute("href")]).toEqual([
      JOB.jobCode,
      `${PAGE}?tab=app&part=photo`,
    ]);
    await press(up, () => address() === `${PAGE}?tab=app&part=photo`);
    expect(address()).toBe(`${PAGE}?tab=app&part=photo`);
  });

  test.each([
    ["#job-card-customer-invites", "invites", "Synthetic Traveller"],
    ["#job-card-feedback", "feedback", "Written by operations or the tour manager"],
  ])(
    "%s: the section moved to the part %s, and stays put for people without the tab",
    async (hash, part, says) => {
      window.history.replaceState(null, "", PAGE);
      const card = await mount(["Operations"]);
      expect(card.querySelector("#job-card-team")).not.toBeNull();
      expect(card.querySelector(hash)).toBeNull();
      await unmount();

      window.history.replaceState(null, "", `${PAGE}${hash}`);
      const page = await mount(["Operations"]);
      await until(() => openPart(page)?.textContent.includes(says));
      expect(address()).toBe(`${PAGE}?tab=app&part=${part}`);
      await unmount();

      window.history.replaceState(null, "", `${PAGE}${hash}`);
      const older = await mount(["Ticketing"]);
      expect(older.querySelector(hash).textContent).toContain(says);
      expect(`${address()}${window.location.hash}`).toBe(`${PAGE}${hash}`);
    }
  );

  test("Operations with only one group of the trip get the Job Card, also from the tab's address", async () => {
    window.history.replaceState(null, "", `${PAGE}?tab=app&part=day-plan`);
    server.payload = { ...PAYLOAD, wholeTrip: false };
    const page = await mount(["Operations", "Tour Manager"]);
    expect(page.querySelector('[role="tab"]')).toBeNull();
    expect(page.querySelector("#job-card-team")).not.toBeNull();
    // What the tab would hold stays on the card, as for everyone without the tab.
    expect(page.querySelector("#job-card-customer-invites").textContent).toContain(
      "Synthetic Traveller"
    );
    expect(page.querySelector("#job-card-feedback")).not.toBeNull();
    expect([...reads].filter((name) => APP_READ.test(name))).toEqual([]);
    await unmount();

    server.payload = { ...PAYLOAD, wholeTrip: true };
    const whole = await mount(["Operations", "Tour Manager"]);
    expect(whole.querySelector('[role="tab"][aria-selected="true"]').textContent).toBe(
      "Traveller app"
    );
  });

  test("An address that names a section holds its place until the person moves", async () => {
    window.history.replaceState(null, "", `${PAGE}#job-card-feedback`);
    const { scrollIntoView } = window.HTMLElement.prototype;
    const scrolled = [];
    window.HTMLElement.prototype.scrollIntoView = function scrollTo() {
      scrolled.push(this.id);
    };
    const page = await mount(["Ticketing"]);
    expect(new Set(scrolled)).toEqual(new Set(["job-card-feedback"]));
    const sections = page.querySelector("#job-card-feedback").parentElement;
    scrolled.length = 0;
    window.dispatchEvent(new window.Event("wheel"));
    await act(async () => sections.append(document.createElement("div")));
    expect(scrolled).toEqual([]);
    window.HTMLElement.prototype.scrollIntoView = scrollIntoView;
  });

  test("Everyone with the tab may read the invites inside it", () => {
    const refused = Object.keys(ROLE_PERMISSIONS).filter((role) => {
      const access = { permissions: getPermissionsForRoles([role]), roles: [role] };
      return canOpenTravellerApp(access) && !canReadCustomerInvites(access);
    });
    expect(refused).toEqual([]);
  });

  test.each([
    ["Operations", true],
    ["Ticketing", false],
  ])("%s: the page keeps room for the tabs while it loads: %p", async (role, room) => {
    server.payload = undefined;
    const page = await mount([role], { loading: true });
    expect(page.querySelector('[data-testid="job-card-loading"]')).not.toBeNull();
    expect(Boolean(page.querySelector('[data-testid="job-card-loading-tabs"]'))).toBe(room);
  });
});
