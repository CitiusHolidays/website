import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { getRolePermissions } from "@convex/crm/lib/rolePolicy";
import { getFunctionName } from "convex/server";
import { JSDOM } from "jsdom";
import { act, useState } from "react";
import { until } from "@/components/portal/portalTestWaits";

const nothing = () => undefined;
const NO_ROWS = [];
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citius.test/portal/recovery",
});
const calls = [];
const loads = [];
let saidTooEarly = false;
let counts;
let signedIn = true;
let wide = true;
let page;
let kind = "email";
let access;
let parts;
let root;

const email = (id, state = "ready", { reason = "service_busy", ...over } = {}) => ({
  eventId: id,
  failures: [{ count: 1, reason }],
  href: "/portal/queries",
  recipient: null,
  retry: { count: state === "ready" ? 1 : 0, state },
  sender: "you",
  title: `Update ${id}`,
  updatedAt: 1000,
  ...over,
});

beforeAll(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: dom.window });
  for (const name of [
    "document",
    "Element",
    "Event",
    "HTMLElement",
    "KeyboardEvent",
    "MouseEvent",
    "MutationObserver",
    "Node",
  ]) {
    globalThis[name] = dom.window[name];
  }
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: dom.window.navigator,
  });
  dom.window.matchMedia = () => ({
    addEventListener: nothing,
    matches: wide,
    removeEventListener: nothing,
  });
  globalThis.matchMedia = dom.window.matchMedia;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  mock.module("convex/react", () => ({
    useAction: () => async () => undefined,
    useConvexAuth: () => ({ isAuthenticated: signedIn, isLoading: false }),
    useMutation: (reference) => (args) => {
      calls.push([getFunctionName(reference), args]);
      return Promise.resolve({ queued: 1 });
    },
    usePaginatedQuery: (_reference, args) => {
      // Like Convex, a page asked for is "LoadingMore" before it is there.
      const [asked, setAsked] = useState(false);
      if (args === "skip") {
        return { loadMore: nothing, results: NO_ROWS, status: "LoadingFirstPage" };
      }
      const loadMore = (count) => {
        loads.push(count);
        saidTooEarly ||= text().includes("Nothing recent here needs you.");
        setAsked(true);
        setTimeout(() => setAsked(false), 0);
      };
      return { loadMore, ...page, ...(asked ? { status: "LoadingMore" } : null) };
    },
    useQuery: (_reference, args) => (args === "skip" ? undefined : counts),
  }));
  mock.module("next/navigation", () => ({
    usePathname: () => "/portal/recovery",
    useRouter: () => ({ replace: nothing }),
    useSearchParams: () => new URLSearchParams(kind ? { kind } : {}),
  }));
  mock.module("@/components/portal/PortalAccessContext", () => ({
    usePortalServerAccess: () => access,
  }));
  const loaded = await Promise.all([
    import("react-dom/client"),
    import("@/components/portal/PortalToast"),
    import("./RecoveryWorkspace"),
    import("./recoveryWords"),
  ]);
  parts = Object.assign({}, ...loaded, { Page: loaded[2].default });
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  calls.length = 0;
  loads.length = 0;
});
afterAll(() => {
  mock.restore();
  dom.window.close();
});

const draw = () =>
  act(async () =>
    root.render(
      <parts.PortalToastProvider>
        <parts.Page />
      </parts.PortalToastProvider>
    )
  );
async function open(next, over = {}) {
  ({ counts, kind = "email", wide = true } = over);
  access = over.access ?? { allowed: true, permissions: [], roles: ["Admin"] };
  page = next;
  root = parts.createRoot(document.body.appendChild(document.createElement("main")));
  await draw();
}
const text = () => document.querySelector("main").textContent;
const names = () => [...document.querySelectorAll("[data-recovery-name]")];
const retryButton = () => document.querySelector('[aria-label^="Send again"]');
const key = (value) =>
  act(async () =>
    document.activeElement.dispatchEvent(
      new dom.window.KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: value })
    )
  );
const admin = { allowed: true, permissions: ["view:emailDeliveryStatus"], roles: ["Admin"] };
const head = { ...admin, roles: ["Sales Head"] };
const priya = { name: "Priya Sample", you: false };

test("while it loads it never says that nothing is stuck", async () => {
  await open({ results: [], status: "LoadingFirstPage" }, { access: admin });
  expect(text()).not.toContain("failed.");
  expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
  page = { results: [], status: "Exhausted" };
  await draw();
  expect(text()).toContain(
    "No email to you has failed, alone or with others, and none to a single colleague."
  );
});

test("a head, who reads only about updates for them, is told no more than that", async () => {
  await open({ results: [], status: "Exhausted" }, { access: head });
  expect(text()).toContain("No email to you, alone or with others, has failed.");
});

test("a head's page with nothing stuck names only what it watches for them", async () => {
  await open(
    { results: [], status: "Exhausted" },
    { access: head, counts: [stuck("email", 0)], kind: "" }
  );
  expect(text()).toContain(
    "Problems with these show up on this page: emails to you (alone or with others)."
  );
});

test.each([
  [
    "recipient",
    "ready",
    "Ask Priya Sample to send it again from their own Recovery page. Nobody else can.",
  ],
  [
    "recipient",
    "off",
    "Then ask Priya Sample to send it again from their own Recovery page. Nobody else can.",
  ],
  ["nobody", "ready", "Nobody can send it again from here. Tell Priya Sample yourself."],
  ["nobody", "off", "Nobody can send it again from here. Tell Priya Sample yourself."],
])(
  "an Admin reads whose email it was, and that %s may send it (%s)",
  async (sender, state, advice) => {
    await open(
      { results: [email("one", state, { recipient: priya, sender })], status: "Exhausted" },
      { access: admin }
    );
    expect(names()[0].textContent).toContain("For Priya Sample");
    expect(text()).toContain("Not sent to Priya Sample: the email service was busy.");
    expect(text()).toContain(advice);
    expect(retryButton()).toBeNull();
  }
);

test("a deleted person's email never shows an empty name", async () => {
  await open(
    {
      results: [
        email("one", "nobody", { recipient: { name: null, you: false }, sender: "nobody" }),
      ],
      status: "Exhausted",
    },
    { access: admin }
  );
  expect(text()).toContain("Not sent to someone who was deleted from the team:");
  expect(text()).not.toContain("null");
});

test("the person it was for is spoken to, and has the button", async () => {
  const recipient = { name: "Priya Sample", you: true };
  await open(
    {
      results: [email("one", "ready", { reason: "address_refused", recipient })],
      status: "Exhausted",
    },
    { access: head }
  );
  expect(text()).toContain("Not sent to you: the email service refused the address.");
  expect(text()).toContain("Check your address in the Team Directory first.");
  expect(text()).toContain("Send again goes once, to you.");
  expect(retryButton()).not.toBeNull();
});

test("an empty first page looks further by itself, then says only that nothing recent is stuck", async () => {
  await open({ results: [], status: "CanLoadMore" }, { access: admin });
  await until(() => text().includes("Nothing recent here needs you."));
  expect(saidTooEarly).toBe(false);
  expect(loads).toEqual([50, 50, 50]);
  expect(text()).toContain("Nothing recent here needs you.");
  expect(text()).toContain("Look further back");
});

test("when the sign-in ends, what was on screen stays and nothing more is asked", async () => {
  await open({ results: [email("one")], status: "CanLoadMore" }, { access: admin });
  signedIn = false;
  await draw();
  signedIn = true;
  expect(text()).toContain("Update one");
  expect(document.querySelector('[aria-busy="true"]')).toBeNull();
});

test("the arrow keys walk the names and the text beside them follows", async () => {
  await open(
    { results: ["one", "two", "three"].map((id) => email(id)), status: "Exhausted" },
    { access: admin }
  );
  expect(document.querySelector("section h2").textContent).toBe("Update one");
  names()[0].focus();
  await key("ArrowDown");
  expect(document.activeElement).toBe(names()[1]);
  expect(document.querySelector("section h2").textContent).toBe("Update two");
  await key("End");
  await key("ArrowDown");
  expect(document.querySelector("section h2").textContent).toBe("Update three");
  await key("Home");
  expect(names()[0].getAttribute("aria-current")).toBe("true");
});

test("when the row that was sent again leaves, the next one opens and has the focus", async () => {
  await open(
    { results: ["one", "two"].map((id) => email(id)), status: "Exhausted" },
    { access: admin }
  );
  retryButton().focus();
  await act(async () => retryButton().click());
  expect(calls).toEqual([["crm/emailRetry:retry", { eventId: "one" }]]);
  page = { results: [email("two")], status: "Exhausted" };
  await draw();
  expect(document.querySelector("section h2").textContent).toBe("Update two");
  expect(document.activeElement).not.toBe(document.body);
});

test("on a phone one row opens in place and closes again", async () => {
  await open(
    { results: ["one", "two"].map((id) => email(id)), status: "Exhausted" },
    { access: admin, wide: false }
  );
  const [first, second] = names();
  expect(first.getAttribute("aria-expanded")).toBe("true");
  await act(async () => second.click());
  expect(second.closest("li").textContent).toContain("What to do");
  expect(first.closest("li").textContent).not.toContain("What to do");
  await act(async () => second.click());
  expect(text()).not.toContain("What to do");
});

test("switched off, sent already or on its way: no button, and the reason", async () => {
  await open({ results: [email("off", "off")], status: "Exhausted" }, { access: admin });
  expect(retryButton()).toBeNull();
  expect(text()).toContain("Sending again is switched off.");
});

test("someone without any of the kinds is told so and nothing is read", async () => {
  await open(
    { results: [email("one")], status: "Exhausted" },
    { access: { allowed: true, permissions: ["view:queries"], roles: ["Sales"] } }
  );
  expect(text()).toContain("Recovery is not open to you");
  expect(text()).not.toContain("Update one");
});

const stuck = (name, count, complete = true) => ({ complete, count, kind: name });
const chosen = () => document.querySelector("#recovery-kind").textContent;

test("without a kind in the address it opens on the first one that has something stuck", async () => {
  await open(
    { results: [email("one")], status: "Exhausted" },
    {
      access: admin,
      counts: [stuck("imports", 0), stuck("email", 1), stuck("reminders", 2)],
      kind: "",
    }
  );
  expect(chosen()).toContain("Email (1)");
  expect(text()).toContain("Update one");
  // It stays there while its rows are worked off, although another kind has more.
  counts = [stuck("imports", 3), stuck("email", 0), stuck("reminders", 2)];
  page = { results: [], status: "Exhausted" };
  await draw();
  expect(chosen()).toContain("Email (0)");
});

test("a kind in the address opens, also when another one has something stuck", async () => {
  await open(
    { results: [], status: "Exhausted" },
    { access: admin, counts: [stuck("imports", 4), stuck("email", 0)], kind: "email" }
  );
  expect(chosen()).toContain("Email (0)");
  expect(text()).toContain("No email to you has failed");
});

test("with nothing stuck anywhere it says so once, for every kind, and not before it knows", async () => {
  await open({ results: [], status: "Exhausted" }, { access: admin, kind: "" });
  expect(text()).not.toContain("needs you");
  expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
  counts = [stuck("imports", 0), stuck("job_card_clean_up", 0), stuck("email", 0)];
  await draw();
  expect(chosen()).toContain("All kinds");
  expect(text()).toContain(
    "Nothing here needs you. Problems with these show up on this page: your imports and those of deleted colleagues, the clean-up of Job Cards that you or a deleted colleague deleted, emails to a single colleague and emails to you (alone or with others)."
  );
  counts = [stuck("imports", 0, false), stuck("email", 0)];
  await draw();
  expect(text()).toContain("Nothing recent here needs you.");
});

test("a passport file that Drive kept is left to the next clean-up, which is not a daily one", async () => {
  const file = {
    count: 6,
    href: "/portal/settings",
    id: "file-1",
    retry: { kind: "passport_file", tempDocId: "file-1" },
    state: "failed",
    subject: "",
    updatedAt: 1000,
  };
  await open(
    { results: [file], status: "Exhausted" },
    { access: { ...admin, permissions: ["manage:settings"] }, kind: "passport_clean_up" }
  );
  expect(text()).toContain("Press Try again, and the next clean-up tries once more.");
  await act(async () => document.querySelector('[aria-label^="Try again"]').click());
  expect(calls).toEqual([["crm/recovery:retryPassportFile", { tempDocId: "file-1" }]]);
  await until(() => document.body.textContent.includes("The next clean-up tries it again"));
  expect(document.body.textContent).not.toContain("daily");
});

test("an import that stopped says where the sheet goes in now", async () => {
  const sheet = {
    count: 3,
    href: "/portal/job-cards/job-1",
    id: "sheet-1",
    retry: null,
    state: "stopped",
    subject: "JC/1",
    total: 5,
    updatedAt: 1000,
  };
  const operations = {
    allowed: true,
    permissions: ["manage:operations", "view:operations"],
    roles: ["Operations"],
  };
  await open({ results: [sheet], status: "Exhausted" }, { access: operations, kind: "imports" });
  expect(text()).toContain(
    "Import the same sheet again where you first did: in Operations, under Sheets on the trip's page, or on the Ticket Dashboard under More, Import Passengers."
  );
  expect(text()).not.toContain("on the Job Card");
});

const wholeAdmin = { ...admin, permissions: getRolePermissions(["Admin"]) };
/** What only the starter can do. */
const STARTERS_ADVICE = /Try again|where you first did|Tell an Admin/;

test.each(["exports", "imports", "job_card_clean_up"])(
  "%s of a deleted colleague: said plainly, nothing to press, and what helps instead",
  async (name) => {
    const left = {
      count: 3,
      href: "/portal/job-cards/1",
      id: "left",
      retry: null,
      startedByDeleted: true,
      state: "failed",
      subject: name === "exports" ? "JC-1 rooming" : "JC-1",
      total: 5,
      updatedAt: 1000,
    };
    await open({ results: [left], status: "Exhausted" }, { access: wholeAdmin, kind: name });
    expect(names()[0].textContent).toContain("Started by a deleted colleague");
    expect(text()).toContain("A colleague who was deleted from the team started this.");
    expect(document.querySelector('[aria-label^="Try again"]')).toBeNull();
    expect(text()).not.toMatch(STARTERS_ADVICE);
    expect(text()).toContain(
      {
        exports:
          "make it yourself in Operations, under Sheets on the trip's page, beside “Rooming list”",
        imports: "Find the same file, then import it in Operations",
        job_card_clean_up: "Tell whoever looks after the CRM which Job Card it was.",
      }[name]
    );
  }
);

test("a first find does not end the search for what deleted colleagues left", async () => {
  const mine = { count: 1, id: "a", retry: null, state: "stopped", subject: "JC-1", total: 2 };
  await open({ results: [mine], status: "CanLoadMore" }, { access: wholeAdmin, kind: "imports" });
  await until(() => loads.length === 3);
  expect(loads).toEqual([50, 50, 50]);
  loads.length = 0;
  await open(
    { results: [mine], status: "CanLoadMore" },
    { access: { ...wholeAdmin, roles: ["Operations Head"] }, kind: "imports" }
  );
  expect(loads).toEqual([]);
});

test("a failed export names the way to its sheet, by the name it has there", async () => {
  const exported = (exportKind) => ({
    count: 0,
    href: "/portal/job-cards/1",
    id: exportKind,
    retry: { commandId: "c", exportKind, jobCardId: "jobCards_1", kind: "export" },
    state: "failed",
    subject: `JC-1 ${exportKind}`,
    total: null,
    updatedAt: 1000,
  });
  const adviceFor = (exportKind) => parts.stuckRow("exports", exported(exportKind)).advice;
  const NAMES = {
    exceptions: "Passports to put right",
    insurance: "Insurance sheet",
    passport: "Passport sheet",
    rooming: "Rooming list",
    traveller: "Traveller list",
    visa: "Visa sheet",
  };
  for (const [exportKind, name] of Object.entries(NAMES)) {
    expect(adviceFor(exportKind)).toBe(
      `Download it in Operations, under Sheets on the trip's page, beside “${name}”. It is made afresh there. Try again clears this line and downloads nothing.`
    );
  }
  expect(adviceFor("passenger")).toBe(
    "Try again makes the same sheet. Download it under Ticketing, with Export Passengers, or in Operations, under Sheets on the trip's page, beside “Passenger list”."
  );
  await open({ results: [exported("rooming")], status: "Exhausted" }, { kind: "exports" });
});
