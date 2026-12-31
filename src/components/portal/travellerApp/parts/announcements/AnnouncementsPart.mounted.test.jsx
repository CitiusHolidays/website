import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { JSDOM } from "jsdom";
import { act, useSyncExternalStore } from "react";
import { dialogIsGone, dialogIsIn, until } from "@/components/portal/portalTestWaits";

const nothing = () => undefined;
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citius.test/portal/job-cards?tab=app",
});
const A = { batchCode: "SRI-A", batchReference: "", id: "batch-a" };
const B = { batchCode: "SRI-B", batchReference: "", id: "batch-b" };
const TEXT = "Please send a photo of your ID.";
const row = (id, over) => ({
  authorName: "Farhan Qureshi",
  batchLabel: "",
  body: `Message ${id}`,
  fromOffice: true,
  id,
  recipientCount: 178,
  seenCount: 0,
  sharedAt: Date.UTC(2026, 11, 19, 6),
  travelBatchId: null,
  updatedAt: 0,
  ...over,
});

const calls = [];
const listeners = new Set();
let sent;
let reach;
let answer;
let loadMore;
let parts;
let root;
let host;

const settled = (step) =>
  act(() => {
    step();
    return Promise.resolve();
  });
const change = (over) =>
  settled(() => {
    Object.assign(sent, over);
    for (const listener of listeners) {
      listener();
    }
  });
const follow = (read) =>
  useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, read);
const setOnline = (online) =>
  settled(() => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: online });
    window.dispatchEvent(new window.Event(online ? "online" : "offline"));
  });
/** Another object each time, as another answer of the server is. */
const people = (recipientCount, withAppCount = 141) => ({ recipientCount, withAppCount });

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
    "HTMLTextAreaElement",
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
    useMutation: () => (args) => {
      calls.push(args);
      return Promise.resolve().then(() => answer(args));
    },
    usePaginatedQuery: (reference) => {
      const list = follow(() => sent[getFunctionName(reference)]);
      return {
        loadMore: () => loadMore(),
        results: list?.rows ?? [],
        status: list?.status ?? "LoadingFirstPage",
      };
    },
    useQueries: (asked) => {
      follow(() => sent.reach);
      follow(() => sent.choices);
      follow(() => sent.recipients);
      const answers = {
        "crm/officeAnnouncements:choices": () => sent.choices,
        "crm/officeAnnouncements:preview": ({ travelBatchId, travellerIds }) =>
          reach(travelBatchId, travellerIds),
        "crm/officeAnnouncements:sentTo": () => sent.recipients,
      };
      return Object.fromEntries(
        Object.entries(asked).map(([key, { args, query }]) => [
          key,
          answers[getFunctionName(query)](args),
        ])
      );
    },
    useQuery: (reference) => follow(() => sent[getFunctionName(reference)]),
  }));
  const loaded = await Promise.all([
    import("react-dom/client"),
    import("@/components/portal/PortalConfirmDialog"),
    import("@/components/portal/PortalToast"),
    import("@/components/portal/PortalAccessContext"),
    import("../../partPlace"),
    import("./AnnouncementsPart"),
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

const whole = (rows, status = "Exhausted") => ({ rows, status });
async function open({ groups = [A, B], page = false, rows = [] } = {}) {
  answer = ({ expectedRecipientCount }) => ({ id: "new", recipientCount: expectedRecipientCount });
  loadMore = nothing;
  reach = (group, chosen) =>
    chosen ? people(chosen.length, chosen.length) : people(group ? 86 : 178);
  sent = {
    choices: [
      { fullName: "Asha Rao", travelBatchId: "batch-a", travellerId: "asha" },
      { fullName: "Ravi Iyer", travelBatchId: "batch-b", travellerId: "ravi" },
      { fullName: "Zoya Khan", travelBatchId: null, travellerId: "zoya" },
    ],
    "crm/fieldSync:listAnnouncements": whole(rows),
    "crm/jobCards:getAppPilot": { canManage: true, enabled: false },
    "crm/jobCards:listTravelBatches": whole(groups),
    recipients: undefined,
  };
  host = document.body.appendChild(document.createElement("div"));
  root = parts.createRoot(host);
  const {
    Part,
    PartPlaceContext,
    PortalAccessProvider,
    PortalConfirmProvider,
    PortalToastProvider,
  } = parts;
  const place = {
    full: false,
    jobCardId: "job-1",
    jobCode: "JC/1",
    jobName: "Himgiri",
    page,
    part: "announcements",
    title: "Announcements",
  };
  const access = { name: "Farhan Qureshi" };
  await act(async () =>
    root.render(
      <PortalAccessProvider access={access}>
        <PortalToastProvider>
          <PortalConfirmProvider>
            <PartPlaceContext value={place}>
              <Part />
            </PartPlaceContext>
          </PortalConfirmProvider>
        </PortalToastProvider>
      </PortalAccessProvider>
    )
  );
}

const named = (name) =>
  [...document.querySelectorAll("button")].find(
    (one) => (one.getAttribute("aria-label") ?? one.textContent.trim()) === name
  );
const press = (name) =>
  settled(() => {
    named(name).focus();
    named(name).click();
  });
const field = () => host.querySelector("textarea");
const write = (value) =>
  settled(() => {
    const { set } = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value");
    set.call(field(), value);
    field().dispatchEvent(new window.Event("input", { bubbles: true }));
  });
const ask = async () => {
  await press("Check and send");
  await until(dialogIsIn);
};
const dialog = () => document.querySelector('[role="dialog"]');
const alertText = () => dialog().querySelector('[role="alert"]')?.textContent ?? "";
const phone = () => host.querySelector('[data-testid="traveller-phone"]').textContent;
const sentRows = () =>
  [...host.querySelectorAll("section li")].map(({ textContent }) => textContent);

test("an empty message is not asked about, and says what it needs", async () => {
  await open();
  await write("  \n ");
  await press("Check and send");
  expect(host.textContent).toContain("Write the message.");
  expect(document.activeElement).toBe(field());
  expect(dialog()).toBeNull();
});

test("two presses on Send are one announcement, with the number that was read", async () => {
  await open();
  await write(`  ${TEXT}\n`);
  expect(phone()).toContain(`${TEXT}From Farhan Qureshi`);
  await ask();
  expect(dialog().textContent).toContain("This goes to 178 people; 141 have the app.");
  await settled(() => {
    const button = named("Send to 178 people");
    button.click();
    button.click();
  });
  await until(dialogIsGone);
  expect(calls).toEqual([
    {
      body: TEXT,
      clientAnnouncementId: expect.any(String),
      expectedRecipientCount: 178,
      jobCardId: "job-1",
      travelBatchId: undefined,
    },
  ]);
  expect(field().value).toBe("");
  expect(document.body.textContent).toContain("Announcement sent to 178 people");
});

test("a retry keeps its name, also after closing; another text or audience gets a new one", async () => {
  await open();
  answer = () => {
    throw new Error("Connection lost");
  };
  await write(TEXT);
  await ask();
  await press("Send to 178 people");
  await until(alertText);
  expect(alertText()).toStartWith("Nothing was sent. Something went wrong");
  await press("Send to 178 people");
  await until(() => calls.length === 2 && alertText());
  await press("Keep writing");
  await until(dialogIsGone);
  expect(field().value).toBe(TEXT);
  await ask();
  await press("Send to 178 people");
  await until(() => calls.length === 3 && alertText());
  await press("Keep writing");
  await until(dialogIsGone);
  await press("SRI-B");
  await ask();
  await press("Send to 86 people");
  await until(() => calls.length === 4 && alertText());
  await press("Keep writing");
  await until(dialogIsGone);
  await write(`${TEXT} Today.`);
  await ask();
  await press("Send to 86 people");
  await until(() => calls.length === 5 && alertText());
  const names = calls.map(({ clientAnnouncementId }) => clientAnnouncementId);
  expect(new Set(names.slice(0, 3)).size).toBe(1);
  expect(new Set(names).size).toBe(3);
  expect(calls[3].travelBatchId).toBe("batch-b");
});

test("a list that changed is never sent to unasked: the new number is asked first", async () => {
  await open();
  await write(TEXT);
  await ask();
  reach = () => people(179, 142);
  await change({ reach: 1 });
  expect(named("Send to 178 people")).toBeDefined();
  answer = () => {
    throw new ConvexError(
      "The list of travellers changed: this would now go to 179. Check it and send again"
    );
  };
  await press("Send to 178 people");
  await until(alertText);
  expect(alertText()).toBe(
    "Nothing was sent. The list of travellers changed: this would now go to 179. Check it and send again."
  );
  expect(dialog().textContent).toContain("This goes to 179 people; 142 have the app.");
  // The number asked now stays as well, whoever joins next.
  reach = () => people(180);
  await change({ reach: 2 });
  answer = () => ({ id: "new", recipientCount: 179 });
  await press("Send to 179 people");
  await until(dialogIsGone);
  expect(calls.map(({ expectedRecipientCount }) => expectedRecipientCount)).toEqual([178, 179]);
});

test("a refusal that comes before the new number asks that number as soon as it is here", async () => {
  await open();
  await write(TEXT);
  await ask();
  answer = () => {
    throw new ConvexError("The list of travellers changed: this would now go to 177");
  };
  await press("Send to 178 people");
  await until(alertText);
  reach = () => people(177);
  await change({ reach: 1 });
  expect(named("Send to 178 people")).toBeUndefined();
  expect(named("Send to 177 people")).toBeDefined();
  expect(alertText()).toContain("this would now go to 177.");
});

test("a group removed meanwhile does not become the whole trip", async () => {
  await open();
  await write(TEXT);
  await press("SRI-B");
  await change({ "crm/jobCards:listTravelBatches": whole([A]) });
  expect(host.textContent).toContain("SRI-B is no longer on this trip");
  expect(named("Check and send").disabled).toBe(true);
  expect(field().value).toBe(TEXT);
  await press("Whole trip");
  expect(named("Check and send").disabled).toBe(false);
});

test("with many groups they are a list, and the one chosen there gets it", async () => {
  const many = ["C", "D", "E"].map((code) => ({ ...A, batchCode: `SRI-${code}`, id: code }));
  await open({ groups: [A, B, ...many] });
  await write(TEXT);
  const list = host.querySelector('[role="combobox"]');
  expect(list.getAttribute("aria-label")).toBe("Who gets it");
  expect(named("SRI-B")).toBeUndefined();
  await act(async () => {
    list.focus();
    await new Promise((resolve) => setTimeout(resolve, 0));
    for (const key of "SRI-D") {
      list.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key }));
    }
  });
  await until(() => list.textContent.includes("SRI-D"));
  await ask();
  expect(dialog().textContent).toContain("Only SRI-D");
  await press("Send to 86 people");
  await until(dialogIsGone);
  expect(calls.map(({ travelBatchId }) => travelBatchId)).toEqual(["D"]);
});

test("a trip switched off, or a number that cannot be read, keeps the text", async () => {
  await open({ page: true });
  await write(TEXT);
  reach = () => new ConvexError("APP_PILOT_OFF");
  await change({ reach: 1 });
  expect(host.textContent).toContain("Travellers do not see this trip yet");
  expect(host.querySelector('[role="switch"]')).not.toBeNull();
  expect(named("Check and send").disabled).toBe(true);
  reach = () => new Error("Server Error");
  await change({ reach: 2 });
  expect(host.textContent).toContain("The number of people could not be read");
  expect(field().value).toBe(TEXT);
});

test("offline nothing is asked of the server; a line lost midway says it goes out once", async () => {
  await open();
  await write(TEXT);
  await ask();
  await setOnline(false);
  await press("Send to 178 people");
  expect(calls).toEqual([]);
  expect(alertText()).toContain("You are offline.");
  await setOnline(true);
  let arrive;
  answer = () =>
    new Promise((resolve) => {
      arrive = resolve;
    });
  await press("Send to 178 people");
  await setOnline(false);
  expect(dialog().textContent).toContain("It goes out once, as soon as you are back.");
  await setOnline(true);
  await settled(() => arrive({ id: "new", recipientCount: 178 }));
  await until(dialogIsGone);
  expect(calls).toHaveLength(1);
});

test("Sent holds the office's own only, looks on for them, and shows ten at a time", async () => {
  await open();
  let asked = 0;
  loadMore = () => {
    asked += 1;
  };
  const manager = row("tm", { authorName: "Rohan Mehta", fromOffice: false });
  await change({ "crm/fieldSync:listAnnouncements": whole([manager], "CanLoadMore") });
  expect(asked).toBeGreaterThan(0);
  expect(host.textContent).not.toContain("Nothing sent from the office yet.");
  const office = Array.from({ length: 12 }, (_, index) => row(`office-${index}`));
  const ofB = row("only-b", { batchLabel: "B", recipientCount: 86, travelBatchId: "batch-b" });
  await change({ "crm/fieldSync:listAnnouncements": whole([ofB, manager, ...office]) });
  expect(sentRows()).toHaveLength(10);
  expect(sentRows()[0]).toContain("by Farhan QureshiSRI-B, 86");
  expect(sentRows()[1]).toContain("Whole trip, 178");
  expect(host.textContent).not.toContain("Message tm");
  // Everyone's phone has no message to one group; that group's has.
  expect(phone()).not.toContain("Message only-b");
  await press("SRI-B");
  expect(phone()).toContain("Message only-bFrom Farhan Qureshi · ");
  await press("Show older ones");
  expect(sentRows()).toHaveLength(13);
  expect(named("Show older ones")).toBeUndefined();
});

const boxes = () => [...host.querySelectorAll('[role="checkbox"]')];
const tick = (name) =>
  settled(() =>
    boxes()
      .find(({ textContent }) => textContent.startsWith(name))
      .click()
  );
const search = (value) =>
  settled(() => {
    const input = host.querySelector('input[type="search"]');
    const { set } = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
    set.call(input, value);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });

test("travellers found by name or group and ticked are the only ones it goes to", async () => {
  await open();
  await write(TEXT);
  await press("Chosen travellers");
  expect(host.textContent).toContain("Tick who gets it.");
  expect(named("Check and send").disabled).toBe(true);
  await search("sri-b");
  expect(boxes().map(({ textContent }) => textContent)).toEqual(["Ravi IyerSRI-B"]);
  await tick("Ravi");
  await search("zoya");
  await tick("Zoya");
  // What was ticked stays, also while the search hides it.
  expect(host.textContent).toContain("2 chosen: Ravi Iyer and Zoya Khan");
  await ask();
  expect(dialog().textContent).toContain("This goes to 2 people; all of them have the app.");
  expect(dialog().textContent).toContain("Only Ravi Iyer and Zoya Khan.");
  await press("Send to 2 people");
  await until(dialogIsGone);
  expect(calls).toMatchObject([
    { expectedRecipientCount: 2, travelBatchId: undefined, travellerIds: ["ravi", "zoya"] },
  ]);
  // The next message does not go to the same people by itself.
  expect(boxes().some((box) => box.getAttribute("aria-checked") === "true")).toBe(false);
});

test("someone ticked who drops out is taken off, and the smaller number is asked", async () => {
  await open();
  await write(TEXT);
  await press("Chosen travellers");
  await tick("Asha");
  await tick("Zoya");
  await ask();
  answer = ({ expectedRecipientCount, travellerIds }) => {
    if (travellerIds.length !== expectedRecipientCount) {
      throw new ConvexError("The list of travellers changed: this would now go to 1");
    }
    return { id: "new", recipientCount: expectedRecipientCount };
  };
  await change({ choices: sent.choices.slice(0, 2) });
  // The number that was read stays on the button until the server has refused it.
  await press("Send to 2 people");
  await until(alertText);
  expect(dialog().textContent).toContain("Only Asha Rao.");
  await press("Send to 1 person");
  await until(dialogIsGone);
  expect(calls.map(({ travellerIds }) => travellerIds)).toEqual([["asha"], ["asha"]]);
});

test("the form says who dropped out, and a list that cannot be read keeps the text", async () => {
  await open({ groups: [] });
  await write(TEXT);
  await press("Chosen travellers");
  await tick("Zoya");
  await change({ choices: sent.choices.slice(0, 2) });
  expect(host.textContent).toContain("1 you ticked no longer travels");
  expect(named("Check and send").disabled).toBe(true);
  await change({ choices: new Error("Server Error") });
  expect(host.textContent).toContain("The travellers could not be read");
  expect(field().value).toBe(TEXT);
  await press("Whole trip");
  expect(named("Check and send").disabled).toBe(false);
});

test("a sent one to chosen travellers says who got it, and is on nobody else's phone", async () => {
  await open({ rows: [row("few", { chosen: true, recipientCount: 2 }), row("all")] });
  expect(sentRows()[0]).toContain("Chosen travellers, 2");
  expect(phone()).toContain("Message all");
  expect(phone()).not.toContain("Message few");
  await press("See who got it");
  await change({
    recipients: { gone: 1, people: [{ fullName: "Asha Rao", travellerId: "asha" }] },
  });
  expect(sentRows()[0]).toContain("Asha Rao1 more was on the trip then and is deleted now.");
  await press("Hide who got it");
  expect(sentRows()[0]).not.toContain("Asha Rao");
});
