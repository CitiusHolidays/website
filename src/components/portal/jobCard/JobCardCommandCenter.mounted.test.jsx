import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { JSDOM } from "jsdom";
import { act } from "react";
import { PortalAccessProvider } from "@/components/portal/PortalAccessContext";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { getPermissionsForRoles } from "@/lib/portal/permissions";

// Synthetic people and ids only.
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citius.test/portal/job-cards/jc-1",
});
const noop = () => undefined;
const PAYLOAD = {
  jobCard: {
    clientName: "Synthetic Client",
    confirmedPax: 2,
    destination: "Kochi",
    id: "jc-1",
    jobCode: "JC/TEST/001/26-27",
    status: "In Operations",
  },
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
let access;
/** The page's reads. Like the server, the invites one refuses instead of answering empty. */
const answers = {
  "crm/jobCards:getAppPilot": () => ({
    canManage: false,
    changedAt: null,
    changedByName: null,
    enabled: false,
  }),
  "crm/jobCards:getCommandCenter": () => PAYLOAD,
  "customerTripInvites:listForJobCard": () => {
    if (access.externalTourManager || !access.permissions.includes(P.VIEW_TRAVELLERS)) {
      throw new ConvexError("FORBIDDEN");
    }
    return INVITES;
  },
};

mock.module("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useMutation: () => noop,
  usePaginatedQuery: () => ({ loadMore: noop, results: [], status: "Exhausted" }),
  useQuery: (reference, args) =>
    args === "skip" ? undefined : answers[getFunctionName(reference)]?.(),
}));

let createRoot;
let JobCardCommandCenter;
beforeAll(async () => {
  Object.assign(globalThis, {
    document: dom.window.document,
    Element: dom.window.Element,
    Event: dom.window.Event,
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    Node: dom.window.Node,
    window: dom.window,
  });
  ({ createRoot } = await import("react-dom/client"));
  ({ default: JobCardCommandCenter } = await import("./JobCardCommandCenter"));
});
afterEach(() => document.body.replaceChildren());
afterAll(() => {
  mock.restore();
  dom.window.close();
});

async function mount(roles, externalTourManager = false) {
  access = {
    allowed: true,
    externalTourManager,
    permissions: getPermissionsForRoles(roles),
    roles,
  };
  const page = document.createElement("div");
  document.body.append(page);
  await act(() => {
    createRoot(page).render(
      <PortalAccessProvider access={access}>
        <JobCardCommandCenter jobCardId="jc-1" />
      </PortalAccessProvider>
    );
  });
  return page;
}

for (const role of ["Accounts", "Accounts Head", "Contracting", "Contracting Head", "Finance"]) {
  test(`${role} opens the Job Card although the server refuses them the app invites`, async () => {
    const page = await mount([role]);
    expect(access.permissions).toContain(P.VIEW_JOB_CARDS);
    expect(access.permissions).not.toContain(P.VIEW_TRAVELLERS);
    expect(page.textContent).toContain(PAYLOAD.jobCard.jobCode);
    expect(page.textContent).not.toContain("Synthetic Traveller");
  });
}

test("An external tour manager opens the Job Card without the app invites", async () => {
  const page = await mount(["Tour Manager"], true);
  expect(page.textContent).toContain(PAYLOAD.jobCard.jobCode);
  expect(page.textContent).not.toContain("Synthetic Traveller");
});

test("Staff who may see travellers still get the app invites", async () => {
  const page = await mount(["Operations"]);
  expect(page.textContent).toContain("Synthetic Traveller");
});
