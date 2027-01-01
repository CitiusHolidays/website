import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { JSDOM } from "jsdom";
import { act, useSyncExternalStore } from "react";
import {
  aMoment,
  dialogIsGone,
  dialogIsIn,
  questionIsIn,
  until,
} from "@/components/portal/portalTestWaits";

const nothing = () => undefined;
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citius.test/portal/job-cards/job-1?tab=app&part=invites",
});
const NOW = Date.UTC(2026, 11, 15, 6);
const FIRST_LINE = "Nothing was sent. ";

const calls = [];
const listeners = new Set();
/** What the server holds: the travellers, and why some cannot be emailed. */
let trip;
let answer;
let parts;
let root;
let host;

const settled = (step) =>
  act(() => {
    step();
    return Promise.resolve();
  });
const publish = () => {
  trip.version += 1;
  for (const listener of listeners) {
    listener();
  }
};
const change = (over) =>
  settled(() => {
    Object.assign(trip, over);
    publish();
  });
const follow = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => trip.version
  );
const setOnline = (online) =>
  settled(() => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: online });
    window.dispatchEvent(new window.Event(online ? "online" : "offline"));
  });

const traveller = (index, over) => ({
  appAccess: "none",
  delivery: null,
  fullName: `Traveller ${index}`,
  invite: null,
  inviteBlockedReason: null,
  isMinor: false,
  travellerId: `t${index}`,
  ...over,
});
const many = (count) => Array.from({ length: count }, (_, index) => traveller(index));
const emailed = (row, id, delivery) => ({
  ...row,
  appAccess: "invited",
  delivery: { channel: "email", failure: null, updatedAt: NOW, ...delivery },
  invite: {
    channel: "email",
    claimedAt: null,
    createdAt: NOW,
    createdByName: "Farhan",
    expiresAt: NOW + 5,
    id,
    status: "pending",
  },
});
const preview = () =>
  trip.refusal ?? {
    paused: trip.paused,
    phoneWithoutCountryCode: trip.noCode.map((travellerId) => ({ fullName: "", travellerId })),
    recipientCount: trip.rows.length - trip.skipped.length,
    skipped: trip.skipped.map(([travellerId, reason]) => ({ fullName: "", reason, travellerId })),
  };
/** One array for good, as the client gives the same answer until it changes. */
const LOSE_IT = ["Traveller 0", "Synthetic Organiser"];
const READS = {
  "crm/jobCards:getAppPilot": () => ({ canManage: true, enabled: false }),
  "crm/jobCards:getCommandCenter": () => ({
    jobCard: {
      destination: "Kashmir",
      travelEndDate: "2027-01-18",
      travelStartDate: "2027-01-14",
    },
  }),
  "customerTripAccess:listForJobCard": () => trip.access,
  "customerTripAccess:whoLosesTrip": () => LOSE_IT,
  "customerTripInvites:listForJobCard": () =>
    trip.rows && { canInvite: trip.canInvite, rows: trip.rows },
};

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: dom.window.navigator,
  });
  for (const name of [
    "document",
    "Element",
    "Event",
    "HTMLAnchorElement",
    "HTMLButtonElement",
    "HTMLElement",
    "HTMLInputElement",
    "KeyboardEvent",
    "MouseEvent",
    "MutationObserver",
    "Node",
    "PointerEvent",
    "SVGElement",
  ]) {
    globalThis[name] = dom.window[name];
  }
  globalThis.ResizeObserver = class {
    disconnect = nothing;
    observe = nothing;
    unobserve = nothing;
  };
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(() => callback(performance.now()), 5);
  globalThis.cancelAnimationFrame = clearTimeout;
  dom.window.Element.prototype.getClientRects = () => [{}];
  dom.window.HTMLElement.prototype.scrollIntoView = nothing;
  dom.window.matchMedia = (media) => ({
    addEventListener: nothing,
    matches: false,
    media: String(media),
    removeEventListener: nothing,
  });
  globalThis.matchMedia = dom.window.matchMedia;
  mock.module("convex/react", () => ({
    useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
    useMutation: (reference) => (args) => {
      const [, name] = getFunctionName(reference).split(":");
      calls.push({ name, ...args });
      return Promise.resolve().then(() => answer(name, args));
    },
    usePaginatedQuery: () => ({ loadMore: nothing, results: [], status: "Exhausted" }),
    useQueries: (asked) => {
      follow();
      return Object.fromEntries(Object.keys(asked).map((key) => [key, trip.rows && preview()]));
    },
    useQuery: (reference) => {
      follow();
      return READS[getFunctionName(reference)]?.();
    },
  }));
  const loaded = await Promise.all([
    import("react-dom/client"),
    import("@/components/portal/PortalConfirmDialog"),
    import("@/components/portal/PortalToast"),
    import("@/components/portal/PortalUnsavedChanges"),
    import("@/lib/portal/pageLeave"),
    import("../../partPlace"),
    import("./InvitesPart"),
  ]);
  parts = Object.assign({}, ...loaded, { Part: loaded.at(-1).default });
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  calls.length = 0;
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
});
afterAll(() => {
  mock.restore();
  dom.window.close();
});

/** The server as it is when nothing goes wrong. */
function accept(name, { invites, travellerIds }) {
  if (name === "createInvites") {
    const made = invites.map(({ travellerId }) => ({
      expiresAt: NOW + 9,
      inviteId: `link-${travellerId}`,
      travellerId,
    }));
    return made;
  }
  const skipped = new Set(trip.skipped.map(([id]) => id));
  const going = new Set(travellerIds.filter((id) => !skipped.has(id)));
  const round = calls.length;
  trip.rows = trip.rows.map((row) =>
    going.has(row.travellerId)
      ? emailed(row, `${row.travellerId}-${round}`, { status: "sending" })
      : row
  );
  publish();
  return { channel: "email", recipientCount: going.size };
}

async function open(over = {}) {
  answer = accept;
  trip = {
    canInvite: true,
    noCode: [],
    paused: false,
    refusal: null,
    rows: many(3),
    skipped: [],
    version: 0,
    ...over,
  };
  host = document.body.appendChild(document.createElement("div"));
  root = parts.createRoot(host);
  const { LeaveScope, Part, PartPlaceContext, PortalConfirmProvider, PortalToastProvider } = parts;
  const place = {
    full: false,
    jobCardId: "job-1",
    jobCode: "JC/1",
    jobName: "Himgiri",
    page: false,
    part: "invites",
    title: "Invites",
  };
  await act(async () =>
    root.render(
      <PortalToastProvider>
        <PortalConfirmProvider>
          <PartPlaceContext value={place}>
            <LeaveScope leaves={(to) => to.searchParams.get("part") !== "invites"}>
              <Part />
            </LeaveScope>
          </PartPlaceContext>
        </PortalConfirmProvider>
      </PortalToastProvider>
    )
  );
}

const named = (name, scope = document) =>
  [...scope.querySelectorAll("button")].find(
    (one) => (one.getAttribute("aria-label") ?? one.textContent.trim()) === name
  );
const press = async (name, scope) => {
  await settled(() => {
    named(name, scope).focus();
    named(name, scope).click();
  });
};
const ask = async (name, scope) => {
  await press(name, scope);
  await until(dialogIsIn);
};
const group = (id) => host.querySelector(`[data-invite-group="${id}"]`);
const dialog = () => document.querySelector('[role="dialog"]');
const alertText = () => dialog()?.querySelector('[role="alert"]')?.textContent ?? "";
const sends = () => calls.filter(({ name }) => name === "send");
const linksShown = () => host.textContent.split("#token=").length - 1;

test("twenty are invited, one fails and is tried again, one has no email address", async () => {
  await open({ noCode: ["t3"], rows: many(21), skipped: [["t20", "no_email"]] });
  expect(group("open").textContent).toContain("20 ready, 1 without an email address");
  await ask("Invite 20 travellers");
  expect(dialog().textContent).toContain("20 travellers will be emailed");
  expect(dialog().textContent).toContain("1 traveller left outNo email addressTraveller 20");
  expect(dialog().textContent).toContain("No country code on the phone number of Traveller 3.");
  await settled(() => {
    const button = named("Email 20 travellers");
    button.click();
    button.click();
  });
  await until(dialogIsGone);
  expect(sends()).toHaveLength(1);
  expect(sends()[0]).toMatchObject({ expectedRecipientCount: 20, jobCardId: "job-1" });
  expect(group("sending").textContent).toContain("20 travellers");
  // Nobody is left to invite, so the button is gone and the list has the person's place.
  await until(() => document.activeElement.id === "invite-list");
  expect(document.activeElement.id).toBe("invite-list");

  await change({
    rows: trip.rows.map((row, index) => {
      if (row.appAccess === "none") {
        return row;
      }
      return index === 0
        ? emailed(row, row.invite.id, { failure: "not_accepted", status: "failed" })
        : emailed(row, row.invite.id, { status: "sent" });
    }),
  });
  expect(group("invited").textContent).toContain("19 travellers");
  expect(group("failed").textContent).toContain("Check the address");
  await ask("Try again", group("failed"));
  expect(dialog().textContent).toContain("A link they already have stops working.");
  await press("Email 1 traveller");
  await until(dialogIsGone);
  const [first, second] = sends();
  expect(second.travellerIds).toEqual(["t0"]);
  expect(second.clientSendId).not.toBe(first.clientSendId);
});

test("when the people change after the question, the new number is asked before anything goes out", async () => {
  await open();
  await ask("Invite 3 travellers");
  await change({ skipped: [["t1", "no_email"]] });
  expect(named("Email 3 travellers")).toBeDefined();
  answer = () => {
    throw new ConvexError(
      "The list of travellers changed: this would now go to 2. Check it and send again"
    );
  };
  await press("Email 3 travellers");
  await until(alertText);
  expect(alertText()).toBe(
    `${FIRST_LINE}The list of travellers changed: this would now go to 2. Check it and send again.`
  );
  answer = accept;
  await press("Email 2 travellers");
  await until(dialogIsGone);
  expect(sends().map(({ expectedRecipientCount }) => expectedRecipientCount)).toEqual([3, 2]);
});

test("a retry of one send keeps its name, also after closing, until those people were invited", async () => {
  await open({ rows: many(1) });
  answer = () => {
    throw new Error("Connection lost");
  };
  await ask("Invite 1 traveller");
  await press("Email 1 traveller");
  await until(alertText);
  await press("Not now");
  await until(dialogIsGone);
  await ask("Invite 1 traveller");
  await press("Email 1 traveller");
  await until(() => sends().length === 2 && alertText());
  await press("Not now");
  await until(dialogIsGone);
  // It had gone out after all, and then failed: this is another send.
  await change({
    rows: [emailed(trip.rows[0], "went", { failure: "may_have_arrived", status: "failed" })],
  });
  expect(group("failed")).toBeNull();
  expect(group("unsure").textContent).toContain("May have arrived");
  await ask("Try again", group("unsure"));
  await press("Email 1 traveller");
  await until(() => sends().length === 3);
  const [one, two, three] = sends().map(({ clientSendId }) => clientSendId);
  expect(two).toBe(one);
  expect(three).not.toBe(one);
});

test("switched off, it says so and links still work; they are not lost without a question", async () => {
  await open({ paused: true, skipped: [["t2", "no_email"]] });
  expect(host.textContent).toContain("Invite emails are switched off");
  expect(named("Invite 2 travellers")).toBeUndefined();
  await press("Make 3 links");
  await until(() => linksShown() === 3);
  expect(calls[0].invites).toHaveLength(3);
  expect(host.innerHTML).not.toContain(calls[0].invites[0].tokenHash);
  expect(window.location.href).not.toContain("token");

  let left = 0;
  const leave = () =>
    parts.leavePageFor("/portal/job-cards/job-1?tab=app&part=photo", () => {
      left += 1;
    });
  await settled(leave);
  await until(() => document.querySelector('[role="alertdialog"]'));
  expect(document.querySelector('[role="alertdialog"]').textContent).toContain(
    "Leave without these links?"
  );
  await press("Stay here");
  await until(dialogIsGone);
  expect([left, linksShown()]).toEqual([0, 3]);
  // Making the part larger keeps it where it is, so nothing is asked.
  let larger = 0;
  await settled(() =>
    parts.leavePageFor("/portal/job-cards/job-1?tab=app&part=invites&full=1", () => {
      larger += 1;
    })
  );
  expect([larger, linksShown()]).toEqual([1, 3]);
  await settled(leave);
  await until(() => named("Leave without them"));
  await press("Leave without them");
  await until(() => left === 1);
  expect([left, linksShown()]).toEqual([1, 0]);
});

test("a second round keeps the first links, and one that no longer works is not offered to copy", async () => {
  await open({ paused: true, rows: many(2) });
  await settled(() => host.querySelector('[aria-label="Select Traveller 0"]').click());
  await press("Make 1 link");
  await until(() => linksShown() === 1);
  await settled(() => host.querySelector('[aria-label="Select Traveller 1"]').click());
  await press("Make 1 link");
  await until(() => linksShown() === 2);
  const claimed = emailed(trip.rows[0], "link-t0", {});
  await change({
    rows: [
      { ...claimed, appAccess: "joined", invite: { ...claimed.invite, status: "claimed" } },
      trip.rows[1],
    ],
  });
  expect(linksShown()).toBe(1);
  expect(host.textContent).toContain("Used: they opened the app");
  expect(host.textContent).toContain("1 invite link, shown only now");
  // Their email address was changed: the server ended the link, so it is not here to copy either.
  const ended = emailed(trip.rows[1], "link-t1", {});
  await change({
    rows: [
      trip.rows[0],
      { ...ended, appAccess: "none", invite: { ...ended.invite, status: "revoked" } },
    ],
  });
  expect(linksShown()).toBe(0);
  expect(host.textContent).toContain("This link has ended. Make a new one");
});

test("links made before a batch failed are kept, and only the others stay ticked", async () => {
  await open({ paused: true, rows: many(60) });
  answer = (name, args) => {
    if (calls.length > 1) {
      throw new ConvexError("Traveller not found on this Job Card");
    }
    return accept(name, args);
  };
  await press("See who: Not invited");
  await settled(() => host.querySelector('[data-invite-group="open"] [role="checkbox"]').click());
  expect(host.textContent).toContain("60 selected");
  await press("Make 60 links", host.querySelector(".sticky.bottom-3"));
  await until(() => host.textContent.includes("Traveller not found on this Job Card"));
  expect(linksShown()).toBe(50);
  expect(host.textContent).toContain("10 selected");
});

test("a long list shows ten, and two hundred are invited at a time", async () => {
  await open({ rows: many(340) });
  await press("See who: Not invited");
  expect(group("open").querySelectorAll("li")).toHaveLength(10);
  await press("Show all 340 travellers");
  expect(group("open").querySelectorAll("li")).toHaveLength(340);
  expect(document.activeElement.textContent).toBe("Traveller 10");
  await ask("Invite 200 of 340 travellers");
  expect(dialog().textContent).toContain("200 go at a time. Invite the other 140 after this.");
  await press("Email 200 travellers");
  await until(dialogIsGone);
  expect(sends()[0].travellerIds).toHaveLength(200);
  expect(named("Invite 140 travellers")).toBeDefined();
});

test.each([
  ["APP_PILOT_OFF", "Travellers do not see this trip yet"],
  ["FORBIDDEN", "You cannot email these invites"],
  ["Server Error", "Who can be emailed could not be read"],
])("%s: nobody is offered an email, the list stays and links can be made", async (code, says) => {
  await open({ refusal: code === "Server Error" ? new Error(code) : new ConvexError(code) });
  expect(host.textContent).toContain(says);
  expect(host.textContent).toContain("Traveller 2");
  expect(named("Invite 3 travellers")).toBeUndefined();
  expect(named("Make 3 links")).toBeDefined();
});

test("offline nothing is asked of the server; a line lost midway says it goes out once", async () => {
  await open();
  await ask("Invite 3 travellers");
  await setOnline(false);
  await press("Email 3 travellers");
  expect(alertText()).toContain("You are offline.");
  expect(calls).toEqual([]);
  await setOnline(true);
  let arrive;
  answer = () =>
    new Promise((resolve) => {
      arrive = resolve;
    });
  await press("Email 3 travellers");
  await setOnline(false);
  expect(dialog().textContent).toContain("It goes out once, as soon as you are back.");
  await setOnline(true);
  await settled(() => arrive({ channel: "email", recipientCount: 3 }));
  await until(dialogIsGone);
  expect(sends()).toHaveLength(1);
});

test("someone who may not make links can still email, and an empty trip says so", async () => {
  await open({ canInvite: false });
  await settled(() => host.querySelector('[aria-label="Select Traveller 1"]').click());
  expect(named("Email 1")).toBeDefined();
  expect(named("Make 1 link")).toBeUndefined();
  await change({ rows: [] });
  await aMoment();
  expect(host.textContent).toContain("This trip has no travellers to invite yet.");
});

test("the empty phone says what it waits for, and nothing while the travellers load", async () => {
  const WAITS = "once this trip has a traveller marked as an adult";
  await open({ rows: undefined });
  expect(host.textContent).not.toContain(WAITS);
  await change({ rows: [] });
  expect(host.textContent).toContain(WAITS);
  await change({
    rows: [
      traveller(0, { inviteBlockedReason: "minor", isMinor: true }),
      traveller(1, { inviteBlockedReason: "age_not_recorded" }),
    ],
    skipped: [
      ["t0", "minor"],
      ["t1", "age_not_recorded"],
    ],
  });
  expect(host.textContent).toContain(WAITS);

  // An adult's letter is drawn, also while the trip is not shown to travellers.
  await change({ refusal: new ConvexError("APP_PILOT_OFF"), rows: many(1), skipped: [] });
  expect(host.textContent).not.toContain(WAITS);
  expect(host.textContent).toContain("Each traveller reads their own name");
});

/** The question takes its 150 ms to leave, as it does in a browser for anyone who uses a mouse or a finger. */
function slowLeave() {
  const { prototype } = window.Element;
  prototype.getAnimations = () => [
    { finished: new Promise((resolve) => setTimeout(resolve, 150)), playState: "running" },
  ];
  return () => Reflect.deleteProperty(prototype, "getAnimations");
}

test("letting go of the links puts the person on the list, asked or not", async () => {
  await open({ paused: true });
  const list = () => document.getElementById("invite-list");
  const quick = slowLeave();
  await press("Make 3 links");
  await until(() => linksShown() === 3);
  await press("Done");
  await until(questionIsIn);
  await press("Leave without them");
  await until(dialogIsGone);
  await until(() => document.activeElement === list());
  expect(linksShown()).toBe(0);
  expect(document.activeElement).toBe(list());
  quick();

  // Copied, they are let go of without a question.
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: () => Promise.resolve() },
  });
  await press("Make 3 links");
  await until(() => linksShown() === 3);
  await press("Copy all");
  await until(() => host.textContent.includes("Links copied."));
  await press("Done");
  await until(() => document.activeElement === list());
  expect(document.activeElement).toBe(list());
  if (clipboard) {
    Object.defineProperty(navigator, "clipboard", clipboard);
  } else {
    Reflect.deleteProperty(navigator, "clipboard");
  }
});

const typeReason = (words) =>
  settled(() => {
    const field = dialog().querySelector("textarea");
    Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, "value").set.call(
      field,
      words
    );
    field.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });

test("a trip is taken away and given back in the side panel, each with a reason", async () => {
  const person = {
    fromInvite: true,
    name: "Traveller 0",
    role: "traveller",
    since: NOW,
    travellerId: "t0",
    tripId: "trip-0",
  };
  const rows = many(2).map((row, at) => (at === 0 ? { ...row, appAccess: "joined" } : row));
  await open({ access: { canChange: true, open: [person], taken: [] }, rows });
  // Only for someone who can open the trip.
  expect(named("Take access away: Traveller 1")).toBeUndefined();
  await ask("Take access away: Traveller 0");
  expect(dialog().getAttribute("data-testid")).toBe("portal-record-drawer");
  // Everyone who loses the trip is named before the press.
  expect(dialog().textContent).toContain(
    "Traveller 0 and Synthetic Organiser can't open the trip again"
  );
  await press("Take access away", dialog());
  expect(calls).toEqual([]);
  expect(dialog().querySelector("textarea").getAttribute("aria-invalid")).toBe("true");

  await typeReason("Left the company");
  answer = () => {
    throw new ConvexError("This person no longer has the trip");
  };
  await press("Take access away", dialog());
  await until(alertText);
  expect(alertText()).toContain("This person no longer has the trip");
  expect(dialog().querySelector("textarea").value).toBe("Left the company");
  const taken = {
    by: "Ops Head",
    holdId: "hold-0",
    name: "Traveller 0",
    reason: "Left the company",
    takenAt: NOW,
    travellerId: "t0",
    wrongPerson: false,
  };
  // As with Convex, the lists are new by the time the change answers.
  answer = async () => {
    await change({ access: { canChange: true, open: [], taken: [taken] } });
    return ["Traveller 0", "Synthetic Organiser"];
  };
  await press("Take access away", dialog());
  await until(dialogIsGone);
  await until(() => document.activeElement === named("Give back: Traveller 0"));
  expect(document.activeElement).toBe(named("Give back: Traveller 0"));
  expect(document.body.textContent).toContain(
    "Traveller 0 and Synthetic Organiser can no longer open this trip"
  );
  expect(calls.at(-1)).toEqual({
    name: "takeAway",
    reason: "Left the company",
    tripId: "trip-0",
    wrongPerson: false,
  });

  expect(host.textContent).toContain("Ops Head, 15/12/2026: Left the company");
  // Listed once: not among those who can be invited.
  expect(group("open").textContent).not.toContain("Traveller 0");
  answer = async () => {
    await change({ access: { canChange: true, open: [person], taken: [] } });
    return { opened: 1 };
  };
  await ask("Give back: Traveller 0");
  await typeReason("Back on the trip");
  await press("Give access back", dialog());
  await until(dialogIsGone);
  expect(calls.at(-1)).toEqual({
    holdId: "hold-0",
    name: "giveBack",
    reason: "Back on the trip",
  });
  await until(() => document.activeElement === named("Take access away: Traveller 0"));
  expect(document.activeElement).toBe(named("Take access away: Traveller 0"));
});
