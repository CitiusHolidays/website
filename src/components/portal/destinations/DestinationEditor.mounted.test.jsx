import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { cleanDestinationGuide } from "@convex/lib/destinationGuide";
import { visaWords } from "@convex/lib/visaGuidance";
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
  url: "https://citius.test/portal/destination-pages/g-1",
});
const PHOTO = {
  focus: { x: 0.5, y: 0.5 },
  height: 1440,
  path: "/trip-photo/lake.webp",
  placeholder: "",
  width: 2560,
};
const TEXT = { intro: "Temples", matches: [], sections: [], title: "Kyoto" };
const page = (over) => ({
  draft: { intro: "", matches: [], sections: [], title: "Kyoto" },
  hasUnpublishedChanges: true,
  id: "g-1",
  photo: null,
  published: null,
  publishedAt: null,
  revision: 1,
  tripCount: 0,
  trips: [],
  updatedAt: 1_797_000_000_000,
  updatedByName: "Asha Rao",
  ...over,
});

const calls = [];
const pushed = [];
const uploads = [];
const listeners = new Set();
let guide;
let online = true;
let refusal;
let parts;
let root;
let host;

const send = (next) => {
  guide = next;
  for (const listener of listeners) {
    listener();
  }
};
const settled = (step) =>
  act(() => {
    step();
    return Promise.resolve();
  });
const change = (over) => settled(() => send(over && { ...guide, ...over }));

/** The server's own rules for the three commands the editor sends. */
function answer(name, args) {
  if (refusal) {
    throw new ConvexError(refusal);
  }
  const revision = args.expectedRevision + 1;
  if (name.endsWith(":saveDraft")) {
    const draft = cleanDestinationGuide(args.content);
    if (!args.guideId) {
      return { id: "g-2", revision: 1 };
    }
    if (!guide) {
      throw new ConvexError("This destination was removed");
    }
    send({ ...guide, draft, revision });
    return { id: "g-1", revision };
  }
  if (name.endsWith(":publish")) {
    send({
      ...guide,
      published: args.shown ? guide.draft : null,
      publishedAt: args.shown ? 1_797_000_000_000 : null,
      revision,
    });
    return { id: "g-1", revision };
  }
  return null;
}

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  Object.defineProperty(dom.window.navigator, "onLine", { get: () => online });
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
  globalThis.CSS = { escape: (text) => text };
  globalThis.ResizeObserver = class {
    disconnect = nothing;
    observe = nothing;
    unobserve = nothing;
  };
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(() => callback(performance.now()), 5);
  globalThis.cancelAnimationFrame = clearTimeout;
  globalThis.createImageBitmap = async () => ({ close: nothing, height: 1440, width: 2560 });
  dom.window.Element.prototype.getClientRects = () => [{}];
  dom.window.HTMLElement.prototype.scrollIntoView = nothing;
  dom.window.matchMedia = (media) => ({
    addEventListener: nothing,
    matches: String(media).includes("min-width"),
    media: String(media),
    removeEventListener: nothing,
  });
  globalThis.matchMedia = dom.window.matchMedia;
  mock.module("convex/react", () => ({
    useMutation: (reference) => (args) => {
      const name = getFunctionName(reference);
      calls.push([name.split(":")[1], args]);
      // Offline, Convex keeps the call and gives no answer.
      return online ? Promise.resolve().then(() => answer(name, args)) : new Promise(nothing);
    },
    usePaginatedQuery: nothing,
    useQuery: () =>
      useSyncExternalStore(
        (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        () => guide
      ),
  }));
  mock.module("../travellerApp/parts/photo/sendPhoto", () => ({
    CutOffError: class extends Error {},
    sendPhoto: ({ owner }) => {
      uploads.push(owner);
      return Promise.resolve();
    },
  }));
  const loaded = await Promise.all([
    import("react-dom/client"),
    import("next/dist/shared/lib/app-router-context.shared-runtime"),
    import("@/components/portal/PortalConfirmDialog"),
    import("@/components/portal/PortalToast"),
    import("./DestinationPageWorkspace"),
  ]);
  parts = Object.assign({}, ...loaded, { Page: loaded[4].default });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  calls.length = 0;
  pushed.length = 0;
  uploads.length = 0;
  online = true;
});
afterAll(() => {
  mock.restore();
  dom.window.close();
});

const ROUTER = { prefetch: nothing, push: (href) => pushed.push(href) };
async function show(over) {
  refusal = null;
  guide = page(over);
  host = document.body.appendChild(document.createElement("div"));
  root = parts.createRoot(host);
  const { AppRouterContext, Page, PortalConfirmProvider, PortalToastProvider } = parts;
  await act(async () =>
    root.render(
      <AppRouterContext value={ROUTER}>
        <PortalToastProvider>
          <PortalConfirmProvider>
            <Page guideId="g-1" />
          </PortalConfirmProvider>
        </PortalToastProvider>
      </AppRouterContext>
    )
  );
}

const named = (name, scope = document) =>
  [...scope.querySelectorAll("button")].find(
    (one) => (one.getAttribute("aria-label") ?? one.textContent.trim()) === name
  );
const press = (name, scope) =>
  settled(() => {
    const button = named(name, scope);
    button.focus();
    button.click();
  });
const openSection = (kind) =>
  settled(() => host.querySelector(`[data-section="${kind}"] h3 button`).click());
const field = (label) =>
  [...host.querySelectorAll("input, textarea")]
    .filter((one) => [...(one.labels ?? [])].some((entry) => entry.textContent.startsWith(label)))
    .at(-1);
const write = (label, value) =>
  settled(() => {
    const one = field(label);
    const { prototype } = one.matches("textarea") ? HTMLTextAreaElement : HTMLInputElement;
    one.focus();
    Object.getOwnPropertyDescriptor(prototype, "value").set.call(one, value);
    one.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
const key = (target, name) =>
  settled(() =>
    target.dispatchEvent(new window.KeyboardEvent("keydown", { bubbles: true, key: name }))
  );
const saves = () => calls.filter(([name]) => name === "saveDraft");
const question = () => document.querySelector('[role="alertdialog"]');
const dialog = () => document.querySelector('[role="dialog"]');
const phone = () => host.querySelector('[data-testid="traveller-phone"]').textContent;

test("a page written from nothing reaches the server whole, with its words and numbers", async () => {
  await show();
  await write("Introduction", "Temples and gardens.");
  await write("Suggest it for trips to", "Gion");
  await key(field("Suggest it for trips to"), "Enter");
  for (const kind of ["gettingAround", "money", "food", "dressAndCustoms", "plugsAndPhone"]) {
    // biome-ignore lint/performance/noAwaitInLoops: one page, written in order.
    await openSection(kind);
    await write("What travellers read", `About ${kind}`);
    await openSection(kind);
  }
  await openSection("usefulWords");
  await write("Note above the words", "People like it.");
  await press("Add a word");
  await write("What to say", "Thank you");
  await write("The local word", "Arigato");
  await key(field("The local word"), "Enter");
  await write("What to say", "Hello");
  await write("The local word", "Konnichiwa");
  await press("Add a word");
  await write("What to say", "Sorry");
  await write("The local word", "Sumimasen");
  await openSection("emergencyNumbers");
  await press("Add a number");
  await write("Service", "Police");
  await write("Number", "110");
  await press("Add a number");
  await write("Service", "Ambulance");
  await write("Number", "119");
  await openSection("places");
  await press("Add a place");
  await write("Place", "Kinkaku-ji");
  expect(phone()).toContain("Sumimasen");
  await until(() => guide.draft.sections.length === 8 && host.textContent.includes("Saved"));
  expect(guide.draft.matches).toEqual(["gion"]);
  const bodies = Object.fromEntries(guide.draft.sections.map(({ body, kind }) => [kind, body]));
  expect(bodies).toMatchObject({ food: "About food", usefulWords: "People like it." });
  const rows = Object.fromEntries(guide.draft.sections.map((one) => [one.kind, one.rows]));
  expect(rows.usefulWords).toEqual([
    { label: "Thank you", value: "Arigato" },
    { label: "Hello", value: "Konnichiwa" },
    { label: "Sorry", value: "Sumimasen" },
  ]);
  expect(rows.emergencyNumbers).toEqual([
    { label: "Police", value: "110" },
    { label: "Ambulance", value: "119" },
  ]);
  expect(guide.draft.sections.at(-1).places).toEqual([
    { mapQuery: "Kinkaku-ji", name: "Kinkaku-ji" },
  ]);
});

test("half a pair is refused by name at its field once it is left, and nothing is sent", async () => {
  await show();
  await openSection("usefulWords");
  await press("Add a word");
  await write("What to say", "Thank you");
  const second = () => field("The local word");
  expect(second().getAttribute("aria-invalid")).toBeNull();
  await settled(() => field("Name").focus());
  expect(second().getAttribute("aria-invalid")).toBe("true");
  expect(document.getElementById(second().getAttribute("aria-describedby")).textContent).toBe(
    '"Thank you" in "Useful words" needs the local word beside it'
  );
  expect(host.textContent).toContain("Not saved: Useful words needs putting right");
  await openSection("usefulWords");
  expect(host.querySelector('[data-section="usefulWords"]').textContent).toContain(
    "needs the local word beside it"
  );
  expect(saves()).toEqual([]);
});

test("a removed line can be put back, and the focus stays in the list", async () => {
  const rows = [
    { label: "Police", value: "110" },
    { label: "Ambulance", value: "119" },
  ];
  const sections = [{ body: "", kind: "emergencyNumbers", rows, title: "Emergency numbers" }];
  await show({ draft: { ...TEXT, sections } });
  await openSection("emergencyNumbers");
  await press("Remove Police");
  expect(document.activeElement.getAttribute("aria-label")).toBe("Remove Ambulance");
  expect(host.textContent).toContain("Police is removed.");
  await press("Put it back");
  expect(document.activeElement.value).toBe("Police");
  await until(() => host.textContent.includes("Saved"));
  expect(guide.draft.sections[0].rows ?? []).toEqual(rows);
});

test("two people on one page: only what both changed needs a choice", async () => {
  await show({ draft: TEXT });
  await write("Introduction", "My words");
  const theirs = {
    ...TEXT,
    intro: "Their words",
    sections: [{ body: "Cash only", kind: "money", title: "Money" }],
  };
  await change({ draft: theirs, revision: 2, updatedByName: "Dev Patel" });
  const notice = () => host.querySelector('[role="alert"]');
  expect(notice().textContent).toContain("Dev Patel changed this page while you were writing");
  expect(notice().textContent).toContain("Theirs: Their words");
  expect(host.querySelector('[data-section="money"]').textContent).toContain("Cash only");
  expect(named("Publish")).toBeUndefined();
  expect(host.querySelector("header").textContent).toContain(
    "Not saved until you choose a version"
  );
  // On the phone's view the choice is out of sight, so the button shows the text first.
  await press("On the phone");
  await press("Choose a version");
  expect(document.activeElement).toBe(notice());
  expect(named("Edit").getAttribute("aria-pressed")).toBe("true");
  await press("Keep mine");
  expect(named("Choose a version")).toBeUndefined();
  await until(() => guide.revision === 3);
  expect(saves()[0][1]).toMatchObject({ expectedRevision: 2, guideId: "g-1" });
  expect(guide.draft).toMatchObject({ intro: "My words", sections: [{ body: "Cash only" }] });
});

test("a refused save keeps the text and says why", async () => {
  await show({ draft: TEXT });
  refusal = "Your role cannot change this";
  await write("Introduction", "My words");
  await until(() => host.textContent.includes("Your role cannot change this"));
  expect(field("Introduction").value).toBe("My words");
  refusal = null;
  await press("Save again");
  await until(() => guide.draft.intro === "My words");
  expect(host.textContent).not.toContain("Your last changes are not saved");
});

test("offline it says so, asks before leaving, and does not publish", async () => {
  await show({ draft: TEXT });
  online = false;
  await settled(() => window.dispatchEvent(new window.Event("offline")));
  await write("Introduction", "My words");
  expect(host.textContent).toContain("Offline, not saved yet");
  const link = document.body.appendChild(document.createElement("a"));
  link.href = "/portal/dashboard";
  await settled(() => link.click());
  await until(questionIsIn);
  await press("Keep editing", question());
  await until(() => !question());
  link.remove();
  expect(field("Introduction").value).toBe("My words");
  await press("Publish");
  await until(dialogIsIn);
  expect(dialog().textContent).toContain("The last changes are not saved yet.");
  expect(named("Publish", dialog()).disabled).toBe(true);
  expect(calls.some(([name]) => name === "publish")).toBe(false);
});

test("leaving sends what still waited for a pause in typing", async () => {
  await show({ draft: TEXT });
  await write("Introduction", "Last words");
  expect(saves()).toEqual([]);
  await act(async () => root.unmount());
  expect(saves()[0][1].content.intro).toBe("Last words");
  root = parts.createRoot(host);
});

test("a page removed by someone else keeps what is typed, as a new page", async () => {
  await show({ draft: TEXT, photo: PHOTO });
  refusal = "Not now";
  await write("Introduction", "My words");
  await until(() => host.textContent.includes("Not now"));
  await change(null);
  expect(host.textContent).toContain("Someone else removed this page");
  expect(field("Introduction").value).toBe("My words");
  for (const gone of ["Publish", "Save again", "Change the photo", "More actions for Kyoto"]) {
    expect(named(gone)).toBeUndefined();
  }
  refusal = "Kyoto is already in the library";
  await press("Keep mine as a new page");
  await until(() => host.textContent.includes("Kyoto is already in the library"));
  expect(field("Name").value).toBe("Kyoto");
  expect(field("Introduction").value).toBe("My words");
  expect(pushed).toEqual([]);
  refusal = null;
  await write("Name", "Old Kyoto");
  await press("Keep mine as a new page");
  await until(() => pushed.length > 0);
  const [, args] = saves().at(-1);
  expect(args).toMatchObject({ content: { title: "Old Kyoto" }, expectedRevision: 0 });
  expect(args.guideId).toBeUndefined();
  expect(pushed).toEqual(["/portal/destination-pages/g-2"]);
});

test("a page removed by someone else with nothing unsaved is simply gone", async () => {
  await show({ draft: TEXT });
  await change(null);
  expect(host.textContent).toContain("This destination page is not available");
});

test("removing it from here never says that someone else did", async () => {
  await show({ draft: TEXT });
  refusal = "Not now";
  await write("Introduction", "My words");
  await until(() => host.textContent.includes("Not now"));
  refusal = null;
  await press("More actions for Kyoto");
  await until(() => named("Remove this page"));
  await press("Remove this page");
  await until(questionIsIn);
  const hold = question().querySelector('[data-testid="portal-confirm-hold"]');
  await key(hold, " ");
  await until(() => calls.some(([name]) => name === "remove"));
  await change(null);
  await until(() => pushed.length > 0);
  expect(host.textContent).not.toContain("Someone else removed");
  expect(host.querySelector('[data-testid="destination-page-loading"]')).not.toBeNull();
  expect(pushed).toEqual(["/portal/destination-pages"]);
});

test("publishing says what changes and for how many trips, and travellers read the old text until then", async () => {
  await show({ draft: TEXT, published: TEXT, publishedAt: 1000, tripCount: 3 });
  expect(host.textContent).not.toContain("Draft has changes");
  await write("Introduction", "Shrines");
  expect(host.textContent).toContain("Draft has changes");
  expect(phone()).toContain("Shrines");
  await press("Published");
  expect(phone()).toContain("Temples");
  await press("Publish again");
  await until(dialogIsIn);
  expect(guide.draft.intro).toBe("Shrines");
  expect(dialog().textContent).toContain("Travellers on 3 trips read it straight away.");
  expect(dialog().textContent).toContain("ChangedIntroduction");
  await press("Publish again", dialog());
  await until(dialogIsGone);
  expect(calls.at(-1)).toEqual(["publish", { expectedRevision: 2, guideId: "g-1", shown: true }]);
  expect(phone()).toContain("Shrines");
  expect(host.textContent).not.toContain("Draft has changes");
  await press("More actions for Kyoto");
  await until(() => named("Take it back to draft"));
  await press("Take it back to draft");
  await until(questionIsIn);
  expect(question().textContent).toContain("Travellers on 3 trips stop seeing it straight away.");
  await press("Take it back", question());
  await until(() => guide.published === null);
  expect(calls.at(-1)).toEqual(["publish", { expectedRevision: 3, guideId: "g-1", shown: false }]);
  expect(guide.draft.intro).toBe("Shrines");
});

test("an empty page is not published", async () => {
  await show();
  await press("Publish");
  await until(dialogIsIn);
  expect(dialog().textContent).toContain("Write an introduction or a section first.");
  expect(named("Publish", dialog()).disabled).toBe(true);
});

test("moving the point starts at the point, from the row and from the menu", async () => {
  await show({ draft: TEXT, photo: PHOTO });
  const point = () => host.querySelector('[role="slider"]');
  await press("Move the point");
  await until(() => point() && document.activeElement === point());
  expect(document.activeElement).toBe(point());
  await press("More actions for Kyoto");
  await until(() => named("Move the photo's point"));
  await press("Move the photo's point");
  await until(() => !document.querySelector('[role="menu"]'));
  await aMoment();
  expect(document.activeElement).toBe(point());
});

test("the photo's point, its file and its removal name only the page", async () => {
  await show({ draft: TEXT, photo: PHOTO });
  await press("Move the point");
  await key(host.querySelector('[role="slider"]'), "ArrowRight");
  await press("Save the point");
  await until(() => calls.length > 0);
  expect(calls).toEqual([
    [
      "setFocus",
      {
        destinationGuideId: "g-1",
        focus: { x: 0.51, y: 0.5 },
        seen: { focus: PHOTO.focus, path: PHOTO.path },
      },
    ],
  ]);
  await change({ photo: { ...PHOTO, focus: { x: 0.51, y: 0.5 } } });
  await press("Close");
  const input = host.querySelector('input[type="file"]');
  const file = Object.assign(new Blob([new Uint8Array([0xff, 0xd8, 0xff])]), { name: "a.jpg" });
  Object.defineProperty(input, "files", { value: [file] });
  await settled(() => input.dispatchEvent(new window.Event("change", { bubbles: true })));
  await until(() => uploads.length > 0);
  expect(uploads).toEqual([{ destinationGuideId: "g-1" }]);
  await change({ photo: { ...PHOTO, path: "/trip-photo/new.webp" } });
  await press("More actions for Kyoto");
  await until(() => named("Remove the photo"));
  await press("Remove the photo");
  await until(questionIsIn);
  await key(question().querySelector('[data-testid="portal-confirm-hold"]'), " ");
  await until(() => calls.at(-1)[0] === "remove");
  expect(calls.at(-1)).toEqual(["remove", { destinationGuideId: "g-1" }]);
});

const ASKS_AGAIN = /Checked \d+ days ago\. Check it again/;
const CHECKED_LONG_AGO = /This was checked \d+ days ago/;
const VISA = {
  checkedOn: "2020-03-02",
  documents: ["Paper one", "Paper two"],
  forTravellersWith: "A Sampleland passport",
  howLong: "Three sample days",
  whereToApply: "https://visa.example.test",
};

test("Publish leads to what the visa part lacks: the passport, then the day", async () => {
  await show({ draft: TEXT });
  await openSection("visa");
  await write("Documents", "Paper one\n\nPaper two");
  await write("How long it takes", "Three sample days");
  await write("Where to apply", "http://visa.example.test");
  await settled(() => field("Name").focus());
  expect(host.textContent).toContain("Write a link in full, starting with https://");
  await write("Where to apply", "https://visa.example.test");
  await until(() => guide.draft.visa && host.textContent.includes("Saved"));
  expect(guide.draft.visa).toEqual({ ...VISA, checkedOn: "", forTravellersWith: "" });
  expect(host.textContent).not.toContain("Say which passport");
  await openSection("visa");
  await press("Publish");
  await until(() => document.activeElement === field("For travellers with"));
  expect(dialog()).toBeNull();
  expect(field("For travellers with").getAttribute("aria-invalid")).toBe("true");
  expect(host.textContent).toContain(
    "Say which passport this is for before you publish. Others have other rules"
  );
  await write("For travellers with", "A Sampleland passport");
  expect(host.textContent).not.toContain("Say which passport");
  expect(phone()).toContain("For travellers with a Sampleland passport");
  expect(phone()).toContain("The embassy decides who gets a visa, and its rules can change.");
  await press("Publish");
  await until(() => document.activeElement === field("Last checked with the embassy"));
  expect(host.textContent).toContain("Put in the day it was last checked before you publish");
  expect(calls.some(([name]) => name === "publish")).toBe(false);
  await write("Last checked with the embassy", "02/03/2020");
  await until(() => guide.draft.visa.checkedOn === "2020-03-02");
  await press("Publish");
  await until(dialogIsIn);
  expect(dialog().textContent).toContain("They get: Introduction and Visa.");
});

const visaRow = () => host.querySelector('[data-section="visa"]').textContent;
const ASKS_IN_ROW = "Text changed after the check. Was it checked again?";
const ASKS_AT_DAY = "The text changed after this day was put in.";
const ASKS_IN_DIALOG = "The Visa text changed after the check";

test("words changed after the check are asked about in the row, at the day and in the dialog", async () => {
  const visa = { ...VISA, checkedBy: "Asha Rao", checkedWords: visaWords(VISA) };
  await show({ draft: { ...TEXT, visa }, published: { ...TEXT, visa }, publishedAt: 1000 });
  expect(visaRow()).not.toContain(ASKS_IN_ROW);
  await openSection("visa");
  await write("How long it takes", "Nine sample days");
  expect(visaRow()).toContain(ASKS_AT_DAY);
  await openSection("visa");
  expect(visaRow()).toContain(ASKS_IN_ROW);
  await press("Publish again");
  await until(dialogIsIn);
  expect(dialog().textContent).toContain(ASKS_IN_DIALOG);
  expect(named("Publish again", dialog()).disabled).toBe(false);
  await press("Publish again", dialog());
  await until(dialogIsGone);
  // Published, it is still not the text that was checked.
  expect(visaRow()).toContain(ASKS_IN_ROW);
  await openSection("visa");
  await write("Last checked with the embassy", "02/03/202");
  await write("Last checked with the embassy", "02/03/2020");
  expect(visaRow()).not.toContain(ASKS_AT_DAY);
  await until(() => guide.draft.visa.checkedWords.includes("Nine sample days"));
});

test("whoever opens the page next is asked too, and a check of the same words asks nothing", async () => {
  const visa = { ...VISA, checkedBy: "Asha Rao", checkedWords: visaWords(VISA) };
  const reworded = { ...visa, howLong: "Nine sample days" };
  await show({
    draft: { ...TEXT, visa: reworded },
    published: { ...TEXT, visa },
    publishedAt: 1000,
  });
  expect(visaRow()).toContain(ASKS_IN_ROW);
  await change({ draft: { ...TEXT, visa }, revision: 2 });
  expect(visaRow()).not.toContain(ASKS_IN_ROW);
  await press("Publish again");
  await until(dialogIsIn);
  expect(dialog().textContent).not.toContain(ASKS_IN_DIALOG);
});

test("an old check asks for a new one, and staff read who made it", async () => {
  await show({ draft: { ...TEXT, visa: { ...VISA, checkedBy: "Asha Rao" } } });
  const row = () => host.querySelector('[data-section="visa"]').textContent;
  expect(row()).toMatch(ASKS_AGAIN);
  await openSection("visa");
  expect(row()).toMatch(CHECKED_LONG_AGO);
  expect(row()).toContain("Checked by Asha Rao. Travellers see the visa desk and the date.");
  expect(phone()).toContain("Written by the Citius visa desk. Last checked 2 March 2020.");
  expect(phone()).not.toContain("Asha Rao");
});
