import { afterAll, afterEach, beforeAll, beforeEach, expect, mock, test } from "bun:test";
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
const LONG_AGO = "2020-01-31";
const FAR_OFF = "2999-01-31";
const item = (id, title, over) => ({
  dueDate: LONG_AGO,
  id,
  kind: "traveller",
  note: null,
  title,
  ...over,
});
const PHOTO = item("photo", "Photo ID");
const COVER = item("cover", "Travel insurance", { kind: "citius" });
const PACK = item("pack", "Packing", { dueDate: FAR_OFF });
const ITEMS = [PHOTO, COVER, PACK];

/** What the server has. A test changes it through `change`, as the server would. */
let server;
let calls;
let asked;
let refusals;
let phone;
let parts;
let root;
let host;
const listeners = new Set();
const answers = new Map();

const stateOf = (person, id) => person.states[id] ?? "todo";
const behind = (person) =>
  server.published.filter(({ dueDate, id }) => dueDate < FAR_OFF && stateOf(person, id) === "todo")
    .length;
const countedItems = () =>
  server.published.map((one) => {
    const states = server.people.map((person) => stateOf(person, one.id));
    const count = (state) => states.filter((own) => own === state).length;
    return { ...one, done: count("done"), notNeeded: count("not_needed"), todo: count("todo") };
  });
const READS = {
  editor: () => ({
    draft: server.draft,
    published: server.published,
    publishedAt: server.published && Date.UTC(2026, 11, 14),
    revision: server.revision,
    updatedAt: 0,
    updatedByName: server.by,
  }),
  order: () =>
    server.published && {
      items: countedItems(),
      travellers: server.people
        .map((person) => ({
          behind: behind(person),
          groupCode: person.group,
          travellerId: person.id,
        }))
        .sort((a, b) => b.behind - a.behind),
    },
  progress: () =>
    server.published && {
      behindCount: server.people.filter(behind).length,
      items: countedItems(),
      travellerCount: server.people.length,
    },
  rows: ({ travellerIds }) =>
    server.people
      .filter(({ id }) => travellerIds.includes(id))
      .map((person) => ({
        fullName: person.name,
        groupCode: person.group,
        isMinor: false,
        states: server.published.map(({ id }) => ({
          itemId: id,
          state: stateOf(person, id),
          updatedAt: null,
        })),
        travellerId: person.id,
      })),
};
/** The same object until something changes, as Convex gives it. */
function read({ args, query }) {
  const name = getFunctionName(query).split(":").at(-1);
  if (name === "rows") {
    for (const id of args.travellerIds) {
      asked.add(id);
    }
  }
  const key = `${name} ${JSON.stringify(args)}`;
  if (!answers.has(key)) {
    const refusal = refusals[name];
    answers.set(key, refusal ? new ConvexError(refusal) : READS[name](args));
  }
  return answers.get(key);
}
const WRITES = {
  publish: ({ shown }) => {
    server.published = shown ? server.draft : null;
  },
  saveDraft: ({ items }) => {
    server.draft = items;
  },
  setState: ({ itemId, state, travellerIds }) => {
    const people = server.people.filter(({ id }) => travellerIds.includes(id));
    const changed = people.filter((person) => stateOf(person, itemId) !== state);
    for (const person of changed) {
      person.states = { ...person.states, [itemId]: state };
    }
    return { changed: changed.length };
  },
};
function announce() {
  answers.clear();
  server.version += 1;
  for (const listener of listeners) {
    listener();
  }
}
/** Set by a test that looks at the page while a command is on its way. */
let hold;
async function write(name, args) {
  calls.push({ name, ...args });
  await hold;
  if (refusals[name]) {
    throw new ConvexError(refusals[name]);
  }
  const answer = WRITES[name](args);
  if (name !== "setState") {
    server.revision += 1;
  }
  announce();
  return answer ?? { revision: server.revision };
}

const settled = (step) =>
  act(async () => {
    await step();
  });
const change = (step) =>
  settled(() => {
    step();
    announce();
  });
const setOnline = (online) =>
  settled(() => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: online });
    window.dispatchEvent(new window.Event(online ? "online" : "offline"));
  });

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
    "FocusEvent",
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
    matches: phone && String(media).includes("767.98"),
    media: String(media),
    removeEventListener: nothing,
  });
  globalThis.matchMedia = dom.window.matchMedia;
  mock.module("convex/react", () => ({
    useMutation: (reference) => (args) => write(getFunctionName(reference).split(":").at(-1), args),
    useQueries: (requests) => {
      useSyncExternalStore(
        (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        () => server.version
      );
      return Object.fromEntries(
        Object.entries(requests).map(([key, request]) => [key, read(request)])
      );
    },
  }));
  const loaded = await Promise.all([
    import("react-dom/client"),
    import("next/dist/shared/lib/hooks-client-context.shared-runtime"),
    import("@/components/portal/PortalConfirmDialog"),
    import("@/components/portal/PortalToast"),
    import("../../partPlace"),
    import("./ChecklistPart"),
  ]);
  parts = Object.assign({}, ...loaded, { Part: loaded.at(-1).default });
});

beforeEach(() => {
  answers.clear();
  asked = new Set();
  calls = [];
  hold = undefined;
  phone = false;
  refusals = {};
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
});
afterAll(() => {
  mock.restore();
  dom.window.close();
});

const traveller = (number, over) => ({
  group: null,
  id: `t${number}`,
  name: `Traveller ${number}`,
  states: {},
  ...over,
});
const NO_PARAMS = new URLSearchParams();
async function open({ draft, page = true, people = [], published = ITEMS } = {}) {
  server = {
    by: "Asha Rao",
    draft: draft ?? published,
    people,
    published,
    revision: 1,
    version: 0,
  };
  host = document.body.appendChild(document.createElement("div"));
  root = parts.createRoot(host);
  const {
    Part,
    PartPlaceContext,
    PortalConfirmProvider,
    PortalToastProvider,
    SearchParamsContext,
  } = parts;
  const place = {
    full: false,
    jobCardId: "job-1",
    jobCode: "JC/1",
    jobName: "Himgiri",
    page,
    part: "checklist",
    title: "Checklist",
  };
  await act(async () =>
    root.render(
      <SearchParamsContext value={NO_PARAMS}>
        <PortalToastProvider>
          <PortalConfirmProvider>
            <PartPlaceContext value={place}>
              <Part />
            </PartPlaceContext>
          </PortalConfirmProvider>
        </PortalToastProvider>
      </SearchParamsContext>
    )
  );
}

const nameOf = (one) => one.getAttribute("aria-label") ?? one.textContent.trim();
const named = (name) =>
  [...document.querySelectorAll("button, [role=checkbox], [role=menuitem]")].findLast(
    (one) => nameOf(one) === name
  );
const press = (name) =>
  settled(() => {
    named(name).focus();
    named(name).click();
  });
const pageText = () => document.body.textContent;
const listedNames = () =>
  [...host.querySelectorAll("tr[data-traveller] th")].map(({ textContent }) => textContent);
const cell = (words, title, name) => named(`${words}: ${title}, ${name}`);
const choose = async (from, title, name, to) => {
  await settled(() => cell(from, title, name).click());
  await until(() => document.querySelector('[role="menu"]'));
  await press(to);
};
const type = (label, value) =>
  settled(() => {
    const field = [...host.querySelectorAll("input, textarea")].find((one) =>
      [...(one.labels ?? [])].some(({ textContent }) => textContent.startsWith(label))
    );
    const { prototype } = field.matches("textarea") ? HTMLTextAreaElement : HTMLInputElement;
    Object.getOwnPropertyDescriptor(prototype, "value").set.call(field, value);
    field.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
const openItem = (id) =>
  settled(() => host.querySelector(`[data-item-id="${id}"] button[aria-expanded]`).click());
const callsOf = (name) => calls.filter((call) => call.name === name);

test("2,000 travellers: true totals, and only those on screen are read", async () => {
  // 1,200 have done nothing, 500 of the rest have not packed, which is not due yet.
  const people = Array.from({ length: 2000 }, (_, index) =>
    traveller(index, {
      group: index % 4 === 0 ? "A" : "B",
      states:
        index < 1200 ? {} : { cover: "done", pack: index < 1700 ? "todo" : "done", photo: "done" },
    })
  );
  await open({ people });
  expect(pageText()).toContain("2,000 travelling");
  expect(named("Behind 1,200")).toBeDefined();
  expect(named("Everyone 2,000")).toBeDefined();
  expect(host.querySelector("thead").textContent).toContain("1,200 late, 800 of 2,000");
  expect(host.querySelector("thead").textContent).toContain("300 of 2,000");
  expect(pageText()).toContain("50 of 1,200 shown.");
  expect(listedNames()).toHaveLength(50);
  expect(asked.size).toBe(50);

  await press("Show more");
  expect(pageText()).toContain("100 of 1,200 shown.");
  expect(asked.size).toBe(100);

  await press("A");
  expect(named("Behind 300")).toBeDefined();
  expect(named("Everyone 500")).toBeDefined();
  await press("Everyone 500");
  expect(pageText()).toContain("50 of 500 shown.");
  // Of the 100 read before, every fourth is in A: 25 of these 50 are new.
  expect(asked.size).toBe(125);
});

test("everyone listed can be chosen, but no more than the server takes at once", async () => {
  await open({ people: Array.from({ length: 600 }, (_, index) => traveller(index)) });
  await press("Select every traveller shown");
  expect(pageText()).toContain("50 selected");
  await press("Select all 600");
  expect(pageText()).toContain("600 selected");
  expect(pageText()).toContain("Choose up to 500 at a time.");
  expect(named("Confirm travel insurance for 600")).toBeUndefined();
  expect(asked.size).toBe(50);
});

test("a tick from a traveller moves no row until it is sorted again", async () => {
  await open({ people: [traveller(1), traveller(2), traveller(3)] });
  expect(listedNames()).toEqual(["Traveller 1", "Traveller 2", "Traveller 3"]);
  await change(() => {
    server.people[0].states = { cover: "done", photo: "done" };
  });
  expect(listedNames()).toEqual(["Traveller 1", "Traveller 2", "Traveller 3"]);
  expect(cell("Done", "photo ID", "Traveller 1")).toBeDefined();
  expect(named("Behind 2")).toBeDefined();
  await press("Sort again");
  expect(listedNames()).toEqual(["Traveller 2", "Traveller 3"]);
  expect(named("Sort again")).toBeUndefined();
});

test("ten are marked at once with one command, however often it is pressed", async () => {
  await open({ people: Array.from({ length: 12 }, (_, index) => traveller(index)) });
  for (const { name } of server.people.slice(0, 10)) {
    // biome-ignore lint/performance/noAwaitInLoops: one tick after the other, as a person does.
    await press(`Select ${name}`);
  }
  let arrive;
  hold = new Promise((resolve) => {
    arrive = resolve;
  });
  await settled(() => {
    named("Confirm travel insurance for 10").click();
    named("Confirm travel insurance for 10").click();
  });
  // Shown at once, and dimmed until the server has it.
  expect(cell("Done", "travel insurance", "Traveller 9").className).toContain("portal-saving");
  await settled(() => arrive());
  await until(() => !pageText().includes("10 selected"));
  expect(callsOf("setState")).toEqual([
    {
      itemId: "cover",
      jobCardId: "job-1",
      name: "setState",
      state: "done",
      travellerIds: server.people.slice(0, 10).map(({ id }) => id),
    },
  ]);
  expect(pageText()).toContain("Travel insurance is done for 10 travellers");
  expect(cell("Done", "travel insurance", "Traveller 9").className).not.toContain("portal-saving");
  expect(cell("Late", "travel insurance", "Traveller 10")).toBeDefined();
});

test("many refused: nobody is changed, the reason is said and the choice is kept", async () => {
  await open({ people: [traveller(1), traveller(2)] });
  await press("Select every traveller shown");
  refusals.setState = "One of these travellers is no longer on this trip";
  await press("Confirm travel insurance for 2");
  await until(() => pageText().includes("no longer on this trip"));
  expect(cell("Late", "travel insurance", "Traveller 1")).toBeDefined();
  expect(pageText()).toContain("2 selected");
});

test("someone who leaves the trip is no longer chosen, so never marked", async () => {
  await open({ people: [traveller(1), traveller(2), traveller(3)] });
  await press("Select every traveller shown");
  await change(() => {
    server.people = server.people.slice(1);
  });
  expect(listedNames()).toEqual(["Traveller 2", "Traveller 3"]);
  await press("Confirm travel insurance for 2");
  expect(callsOf("setState")[0].travellerIds).toEqual(["t2", "t3"]);
});

test("a traveller's own tick is corrected for that one; refused, it goes back", async () => {
  await open({ people: [traveller(1, { states: { photo: "done" } }), traveller(2)] });
  await choose("Done", "photo ID", "Traveller 1", "To do");
  expect(calls).toEqual([
    {
      itemId: "photo",
      jobCardId: "job-1",
      name: "setState",
      state: "todo",
      travellerIds: ["t1"],
    },
  ]);
  await until(() => cell("Late", "photo ID", "Traveller 1"));
  refusals.setState = "This item changed";
  await choose("Late", "photo ID", "Traveller 1", "Done");
  await until(() => pageText().includes("This item changed"));
  expect(cell("Late", "photo ID", "Traveller 1")).toBeDefined();
});

test("offline nothing is sent, and the page says why", async () => {
  await open({ people: [traveller(1)] });
  await setOnline(false);
  await choose("Late", "photo ID", "Traveller 1", "Done");
  expect(calls).toEqual([]);
  await until(() => pageText().includes("You are offline"));
  expect(cell("Late", "photo ID", "Traveller 1")).toBeDefined();
});

test("a trip too large to list says so, and its items can still be edited", async () => {
  refusals.order = "The checklist counts trips of up to 2000 travellers";
  await open({ people: [traveller(1)] });
  expect(pageText()).toContain("The travellers cannot be listed");
  expect(pageText()).toContain("counts trips of up to 2000 travellers");
  await press("Edit the items");
  expect(host.querySelector('[data-item-id="photo"]')).not.toBeNull();
});

test("nobody behind is said, with a way to everyone", async () => {
  await open({ people: [traveller(1, { states: { cover: "not_needed", photo: "done" } })] });
  expect(pageText()).toContain("Nobody is behind");
  await press("Show everyone");
  expect(listedNames()).toEqual(["Traveller 1"]);
  expect(cell("Not needed", "travel insurance", "Traveller 1")).toBeDefined();
  expect(cell("To do", "packing", "Traveller 1")).toBeDefined();
});

test("on a phone an item is confirmed for many, and no table is drawn", async () => {
  phone = true;
  await open({ people: [traveller(1), traveller(2), traveller(3)] });
  expect(host.querySelector("table")).toBeNull();
  expect(pageText()).toContain("Late: photo ID, travel insurance");
  await press("By item");
  await settled(() =>
    [...host.querySelectorAll("li button")]
      .find(({ textContent }) => textContent.startsWith("Travel insurance"))
      .click()
  );
  await press("Select Traveller 1");
  await press("Select Traveller 3");
  await press("Confirm for 2");
  await until(() => pageText().includes("Travel insurance is done for 2 travellers"));
  expect(callsOf("setState")[0].travellerIds).toEqual(["t1", "t3"]);
});

test("on a phone a group is chosen in the menu and named under the title", async () => {
  phone = true;
  await open({ people: [traveller(1, { group: "A" }), traveller(2, { group: "B" })] });
  expect(named("Both groups")).toBeUndefined();
  await press("More actions for Checklist");
  await until(() => document.querySelector('[role="menu"]'));
  await press("Only B");
  expect(named("Behind 1")).toBeDefined();
  expect(host.textContent).toContain("Only B");
  expect(host.textContent).not.toContain("Traveller 1");
  await press("By item");
  expect(host.textContent).not.toContain("Only B");
});

test("what is written is saved, then published as it was saved", async () => {
  await open({ draft: ITEMS, people: [traveller(1)], published: null });
  await openItem("photo");
  await type("Name", "  Photo   of your ID ");
  await press("Publish");
  await until(dialogIsIn);
  expect(document.querySelector('[role="dialog"]').textContent).toContain(
    "The first list: 3 items."
  );
  await settled(() => document.querySelector('[role="dialog"] button[type="submit"]').click());
  await until(dialogIsGone);
  expect(dialogIsGone()).toBe(true);
  expect(calls.map(({ expectedRevision, name }) => [name, expectedRevision])).toEqual([
    ["saveDraft", 1],
    ["publish", 2],
  ]);
  expect(server.published[0].title).toBe("Photo of your ID");
});

test("Keep editing closes the question, publishes nothing, and it can be asked again", async () => {
  await open({ draft: ITEMS, people: [traveller(1)], published: null });
  await press("Publish");
  await until(dialogIsIn);
  const keep = [...document.querySelectorAll('[role="dialog"] button')].find(
    (each) => each.textContent === "Keep editing"
  );
  await settled(() => keep.click());
  await until(dialogIsGone);
  expect(dialogIsGone()).toBe(true);
  expect(calls.filter(({ name }) => name === "publish")).toEqual([]);
  await press("Publish");
  await until(dialogIsIn);
  expect(dialogIsIn()).toBe(true);
});

test("an item without a name is not saved; it opens and says what it needs", async () => {
  await open({ draft: ITEMS, published: null });
  await openItem("photo");
  await type("Name", " ");
  await openItem("cover");
  await press("Save draft");
  await until(() => pageText().includes("Give the item a name."));
  expect(calls).toEqual([]);
  expect(pageText()).toContain("Give the item a name.");
  expect(host.querySelector('[data-item-id="photo"] button').getAttribute("aria-expanded")).toBe(
    "true"
  );
});

test("another person's draft stops saving, and nothing typed is lost", async () => {
  await open({ draft: ITEMS, published: null });
  await openItem("photo");
  await type("Name", "Mine");
  await change(() => {
    server.draft = [{ ...PHOTO, title: "Theirs" }, COVER];
    server.revision = 5;
  });
  expect(pageText()).toContain("Asha Rao changed this checklist");
  expect(named("Save draft")).toBeUndefined();
  await press("Keep mine");
  await press("Save draft");
  expect(callsOf("saveDraft").map(({ expectedRevision }) => expectedRevision)).toEqual([5]);
  expect(server.draft.map(({ title }) => title)).toEqual(["Mine", "Travel insurance", "Packing"]);
});

test("a refused or offline save keeps the text and says so", async () => {
  await open({ draft: ITEMS, published: null });
  await openItem("photo");
  await type("Name", "Mine");
  await setOnline(false);
  await press("Save draft");
  expect(calls).toEqual([]);
  expect(pageText()).toContain("Your changes are still here");
  await setOnline(true);
  refusals.saveDraft = "Give each item a shorter name";
  await press("Save draft");
  expect(pageText()).toContain("Give each item a shorter name");
  expect(host.querySelector('[data-item-id="photo"] input').value).toBe("Mine");
});

test("beside the list of parts no traveller is read", async () => {
  await open({ page: false, people: [traveller(1), traveller(2, { states: { photo: "done" } })] });
  expect(pageText()).toContain("1 of 2");
  expect(asked.size).toBe(0);
  expect(named("Open the checklist")).toBeDefined();
});
