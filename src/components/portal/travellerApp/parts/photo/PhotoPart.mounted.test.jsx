import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { JSDOM } from "jsdom";
import { act, useSyncExternalStore } from "react";
import { aMoment, questionIsIn, until } from "@/components/portal/portalTestWaits";

/** The trip's photo, over a made-up server and a made-up line to it. */

const nothing = () => undefined;
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citius.test/portal/job-cards?tab=app",
});

const photo = (path, over) => ({
  focus: { x: 0.5, y: 0.5 },
  height: 1440,
  path: `/trip-photo/${path}.webp`,
  placeholder: "",
  width: 2560,
  ...over,
});
const LIST = {
  batches: [
    { groupCode: "SRI-A", photo: null, travelBatchId: "batch-a" },
    { groupCode: "SRI-B", photo: null, travelBatchId: "batch-b" },
  ],
  trip: photo("trip"),
};
const card = (destinationCover = null) => ({
  destinationCover,
  jobCard: {
    clientName: "Himgiri",
    destination: "Kashmir",
    travelEndDate: "2027-01-18",
    travelStartDate: "2027-01-14",
  },
});

const calls = [];
const listeners = new Set();
/** Every upload that left the page, newest last. */
const uploads = [];
let sent;
let answers;
let parts;
let root;
let host;

const settled = (change) =>
  act(() => {
    change();
    return Promise.resolve();
  });
const send = (list) =>
  settled(() => {
    sent["crm/tripPhotos:listForJob"] = list;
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

/** The browser's own request, driven by the test. */
class FakeRequest extends EventTarget {
  upload = new EventTarget();
  open(_method, address) {
    this.address = address;
  }
  setRequestHeader = nothing;
  send(body) {
    this.body = JSON.parse(body);
    uploads.push(this);
  }
  abort() {
    this.stopped = true;
    this.end("abort");
  }
  progress(loaded, total) {
    const event = Object.assign(new Event("progress"), { lengthComputable: true, loaded, total });
    return settled(() => this.upload.dispatchEvent(event));
  }
  arrived() {
    return settled(() => this.upload.dispatchEvent(new Event("load")));
  }
  end(kind) {
    this.dispatchEvent(new Event(kind));
    this.dispatchEvent(new Event("loadend"));
  }
  answer(response, status = 200) {
    return settled(() => Object.assign(this, { response, status }).end("load"));
  }
}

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
  globalThis.XMLHttpRequest = FakeRequest;
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(() => callback(performance.now()), 5);
  globalThis.cancelAnimationFrame = clearTimeout;
  dom.window.Element.prototype.getClientRects = () => [{}];
  dom.window.Element.prototype.setPointerCapture = nothing;
  dom.window.Element.prototype.getBoundingClientRect = () => ({
    height: 500,
    left: 0,
    top: 0,
    width: 1000,
  });
  dom.window.HTMLElement.prototype.scrollIntoView = nothing;
  dom.window.matchMedia = (media) => ({
    addEventListener: nothing,
    matches: false,
    media: String(media),
    removeEventListener: nothing,
  });
  globalThis.matchMedia = dom.window.matchMedia;
  mock.module("@/lib/auth-client", () => ({
    authClient: { convex: { token: async () => ({ data: { token: "token" } }) } },
  }));
  mock.module("next/navigation", () => ({
    usePathname: () => "/portal/job-cards",
    useRouter: () => ({ push: nothing, replace: nothing }),
    useSearchParams: () => new URLSearchParams(),
  }));
  mock.module("convex/react", () => ({
    useMutation: (reference) => (args) => {
      const [, name] = getFunctionName(reference).split(":");
      calls.push([name, args]);
      return Promise.resolve().then(() => answers[name]?.(args) ?? null);
    },
    usePaginatedQuery: () => ({ loadMore: nothing, results: [], status: "Exhausted" }),
    useQuery: (reference) => follow(() => sent[getFunctionName(reference)]),
  }));
  const loaded = await Promise.all([
    import("react-dom/client"),
    import("@/components/portal/PortalConfirmDialog"),
    import("@/components/portal/PortalToast"),
    import("../../partPlace"),
    import("./PhotoPart"),
  ]);
  parts = Object.assign({}, ...loaded, { PhotoPart: loaded[4].default });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  calls.length = 0;
  uploads.length = 0;
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
});
afterAll(() => dom.window.close());

async function open(list = LIST, cover = card()) {
  globalThis.createImageBitmap = async () => ({ close: nothing, height: 1440, width: 2560 });
  answers = {};
  sent = { "crm/jobCards:getCommandCenter": cover, "crm/tripPhotos:listForJob": list };
  host = document.body.appendChild(document.createElement("div"));
  root = parts.createRoot(host);
  const { PartPlaceContext, PhotoPart, PortalConfirmProvider, PortalToastProvider } = parts;
  const place = {
    full: false,
    jobCardId: "job-1",
    jobCode: "JC/1",
    jobName: "Himgiri",
    page: false,
    part: "photo",
    title: "Photo",
  };
  await act(async () =>
    root.render(
      <PortalToastProvider>
        <PortalConfirmProvider>
          <PartPlaceContext value={place}>
            <PhotoPart />
          </PartPlaceContext>
        </PortalConfirmProvider>
      </PortalToastProvider>
    )
  );
}

const named = (name, kind = "button", scope = document) =>
  [...scope.querySelectorAll(kind)].find(
    (one) => (one.getAttribute("aria-label") ?? one.textContent.trim()) === name
  );
const click = (one) =>
  settled(() => {
    one.focus();
    one.click();
  });
const press = (name) => click(named(name));
const text = () => host.textContent;
const row = (name) =>
  [...host.querySelectorAll('[aria-label="Whose photo"] li')].find((one) =>
    one.textContent.startsWith(name)
  ).textContent;
const point = () => host.querySelector('[role="slider"]');
const where = () => point().getAttribute("aria-valuetext");
const key = (name, over) =>
  settled(() =>
    point().dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: name, ...over }))
  );
const pointer = (type, clientX, clientY) =>
  settled(() =>
    point().dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, clientX, clientY }))
  );
const shown = () => host.querySelector('img[alt^="What travellers"]')?.getAttribute("src");
const onPhone = () => host.querySelector('[data-testid="traveller-phone"] img');
const JPEG = [0xff, 0xd8, 0xff, 0, 0, 0, 0, 0, 0, 0, 0, 0];
const file = (name = "lake.jpg", bytes = JPEG) => new File([new Uint8Array(bytes)], name);

async function choose(chosen, from = "Choose another photo") {
  await press(from);
  const input = host.querySelector('input[type="file"]');
  Object.defineProperty(input, "files", { configurable: true, value: [chosen] });
  await settled(() => input.dispatchEvent(new window.Event("change", { bubbles: true })));
}
async function upload(...args) {
  const before = uploads.length;
  await choose(...args);
  await until(() => uploads.length > before);
  return uploads.at(-1);
}

test("the point moves by key, by hand and by a press, and the phone follows", async () => {
  await open();
  expect(where()).toBe("50% from the left, 50% from the top");
  await key("ArrowRight");
  await key("ArrowUp", { shiftKey: true });
  expect(where()).toBe("51% from the left, 40% from the top");
  await key("ArrowLeft", { metaKey: true });
  expect(where()).toBe("51% from the left, 40% from the top");

  // Taken 10 px from its middle, it does not jump there.
  await pointer("pointerdown", 520, 210);
  await pointer("pointermove", 710, 160);
  expect(where()).toBe("70% from the left, 30% from the top");
  expect(onPhone().style.objectPosition).toStartWith("78.19");
  await key("Escape");
  expect(where()).toBe("51% from the left, 40% from the top");
  await pointer("pointermove", 100, 100);
  expect(where()).toBe("51% from the left, 40% from the top");

  await settled(() =>
    host
      .querySelector('[data-testid="photo-press"]')
      .dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 2000, clientY: 125 }))
  );
  expect(where()).toBe("100% from the left, 25% from the top");
  await press("Undo");
  expect(where()).toBe("50% from the left, 50% from the top");
  expect(document.activeElement).toBe(point());
  expect(calls).toEqual([]);
});

test("a low point is called clear of the name only while the name leaves it clear", async () => {
  await open();
  const CLEAR = "keeps it clear of the trip's name";
  const COVERED = "the name covers part of it";
  await key("ArrowDown", { shiftKey: true });
  await key("ArrowDown", { shiftKey: true });
  await key("ArrowDown", { shiftKey: true });
  expect(where()).toEndWith("80% from the top");
  expect(text()).toContain(CLEAR);
  expect(text()).not.toContain(COVERED);

  const long = card();
  long.jobCard.destination = "Kochi, Munnar & Kumarakom, Kerala";
  await settled(() => {
    sent["crm/jobCards:getCommandCenter"] = long;
    for (const listener of listeners) {
      listener();
    }
  });
  expect(text()).toContain(COVERED);
  expect(text()).not.toContain(CLEAR);

  // Less low, the point stands above even this name.
  await key("ArrowUp", { shiftKey: true });
  await key("ArrowUp", { shiftKey: true });
  expect(text()).toContain(CLEAR);
});

test("a saved point goes to its own photo, and a refused one stays on screen", async () => {
  await open({ ...LIST, batches: [{ ...LIST.batches[0], photo: photo("a") }] });
  await press("SRI-A");
  expect(shown()).toBe("/trip-photo/a.webp");
  await key("ArrowRight");
  answers.setFocus = () => {
    throw new Error("Drag the point onto the photo");
  };
  await press("Save the point");
  await until(() => text().includes("Drag the point onto the photo"));
  expect(text()).toContain("Drag the point onto the photo");
  expect(where()).toBe("51% from the left, 50% from the top");

  answers = {};
  await press("Save the point");
  await until(() => !named("Save the point"));
  expect(calls.at(-1)).toEqual([
    "setFocus",
    {
      focus: { x: 0.51, y: 0.5 },
      jobCardId: "job-1",
      seen: { focus: { x: 0.5, y: 0.5 }, path: "/trip-photo/a.webp" },
      travelBatchId: "batch-a",
    },
  ]);
  expect(document.activeElement).toBe(point());
});

test("another person's move is said, and either point can be kept", async () => {
  await open();
  const theirs = { ...LIST, trip: photo("trip", { focus: { x: 0.2, y: 0.5 } }) };
  await key("ArrowRight");
  await send(theirs);
  expect(text()).toContain("Someone else moved this point");
  await key("ArrowRight");
  expect(text()).toContain("Someone else moved this point");
  await key("ArrowLeft");
  expect(where()).toStartWith("51%");
  await press("Keep mine");
  expect(text()).not.toContain("Someone else");
  expect(where()).toStartWith("51%");

  await send({ ...LIST, trip: photo("trip", { focus: { x: 0.3, y: 0.5 } }) });
  await press("Use theirs");
  expect(where()).toStartWith("30%");
  expect(named("Save the point")).toBeUndefined();
});

test("a point someone else moved a moment ago is not saved over, and goes once theirs was seen", async () => {
  const MOVED = "Someone else moved this point. Yours is still here and is not saved.";
  const theirs = { x: 0.2, y: 0.5 };
  await open();
  await key("ArrowRight");
  answers.setFocus = ({ seen }) => {
    if (seen?.focus.x !== theirs.x) {
      throw new ConvexError(MOVED);
    }
  };
  await press("Save the point");
  await until(() => text().includes(MOVED));
  expect(where()).toStartWith("51%");

  await send({ ...LIST, trip: photo("trip", { focus: theirs }) });
  await press("Keep mine");
  expect(text()).not.toContain("Someone else");
  expect(where()).toStartWith("51%");
  await press("Save the point");
  await until(() => !named("Save the point"));
  expect(calls.at(-1)[1].seen).toEqual({ focus: theirs, path: "/trip-photo/trip.webp" });
});

test.each([
  ["replaced", photo("new"), "chose another photo"],
  ["removed", null, "removed the photo"],
])(
  "a photo %s by another person takes the moved point with it, and says so",
  async (_how, trip, words) => {
    await open();
    await key("ArrowRight");
    await send({ ...LIST, trip });
    expect(text()).toContain(`Someone else ${words} of the whole trip`);
    expect(named("Save the point")).toBeUndefined();
    await press("Close");
    expect(text()).not.toContain("Someone else");
  }
);

test("a file the server would refuse is refused here, before anything is sent", async () => {
  await open();
  await choose(file("scan.jpg", [1, 2, 3, 4]));
  await until(() => text().includes("scan.jpg was not used"));
  expect(text()).toContain("This file is not a photo we can use.");
  globalThis.createImageBitmap = async () => ({ close: nothing, height: 800, width: 600 });
  await choose(file("small.jpg"));
  await until(() => text().includes("small.jpg was not used"));
  expect(text()).toContain("This photo is 600 by 800.");
  await press("Leave it");
  expect(text()).not.toContain("was not used");
  expect(uploads).toEqual([]);
  expect(shown()).toBe("/trip-photo/trip.webp");
});

test("an upload shows how far it is, and the live list brings the photo", async () => {
  await open({ ...LIST, trip: null });
  expect(text()).toContain("No photo of its own. Travellers see a plain cover.");
  expect(onPhone()).toBeNull();
  const request = await upload(file(), "Choose a photo");
  expect(request.body.path).toBe("crm/tripPhotoActions:upload");
  expect(request.body.args[0]).toMatchObject({ bytes: { $bytes: expect.any(String) } });
  await request.progress(40, 100);
  expect(text()).toContain("Uploading, 40%");
  await request.arrived();
  expect(text()).toContain("Making it ready for phones…");
  expect(named("Stop")).toBeUndefined();

  // The photo may show before the server has answered: the answer is still heard.
  await send(LIST);
  expect(shown()).toBe("/trip-photo/trip.webp");
  expect(request.stopped).toBeUndefined();
  await request.answer({ status: "success", value: null });
  await until(() => document.body.textContent.includes("Photo saved"));
  expect(document.body.textContent).toContain("Photo saved");
});

test("a point moved on the old photo is let go of when the new one arrives", async () => {
  await open();
  await key("ArrowRight");
  expect(named("Save the point")).toBeDefined();
  const request = await upload(file(), "Choose another photo");
  await request.arrived();
  await send({ ...LIST, trip: photo("newer") });
  expect(shown()).toBe("/trip-photo/newer.webp");
  await request.answer({ status: "success", value: null });
  expect(where()).toBe("50% from the left, 50% from the top");
  // The same picture comes back: the old move does not come back with it.
  await send(LIST);
  expect(where()).toBe("50% from the left, 50% from the top");
  expect(named("Save the point")).toBeUndefined();
});

test("a cut upload keeps the file and goes again; a late answer does not bring it back", async () => {
  await open();
  const first = await upload(file());
  await first.progress(40, 100);
  await settled(() => first.end("error"));
  await until(() => text().includes("The upload was cut off"));
  expect(text()).toContain("lake.jpg is still chosen here");
  expect(shown()).toBe("/trip-photo/trip.webp");

  await press("Try again");
  await until(() => uploads.length > 1);
  const [, second] = uploads;
  await setOnline(false);
  expect(second.stopped).toBe(true);
  await until(() => text().includes("The upload was cut off"));
  await press("Try again");
  await aMoment();
  expect(uploads.length).toBe(2);
  expect(text()).toContain("The upload was cut off");

  await setOnline(true);
  await press("Try again");
  await until(() => uploads.length > 2);
  await uploads[2].arrived();
  await send({ ...LIST, trip: photo("new") });
  await key("ArrowRight");
  await settled(() => uploads[2].end("error"));
  await aMoment();
  expect(where()).toStartWith("51%");
  expect(shown()).toBe("/trip-photo/new.webp");
  expect(text()).not.toContain("cut off");
});

test("the server's own refusal is shown in its words, and Stop ends an upload", async () => {
  await open();
  const refused = await upload(file());
  await refused.answer(
    { errorData: "This picture moves. Use a still photo.", status: "error" },
    560
  );
  await until(() => text().includes("lake.jpg was not used"));
  expect(text()).toContain("This picture moves. Use a still photo.");

  const stopped = await upload(file());
  await press("Stop");
  expect(stopped.stopped).toBe(true);
  await aMoment();
  expect(text()).not.toContain("cut off");
  expect(shown()).toBe("/trip-photo/trip.webp");
});

test("a group gets its own photo and goes back to the trip's after a question", async () => {
  await open();
  expect(row("SRI-A")).toContain("Uses the trip's photo");
  const request = await upload(file(), "Give SRI-A its own photo");
  expect(request.body.args[0].owner ?? request.body.args[0]).toMatchObject({
    jobCardId: "job-1",
    travelBatchId: "batch-a",
  });
  await request.arrived();
  await send({ ...LIST, batches: [{ ...LIST.batches[0], photo: photo("a") }, LIST.batches[1]] });
  expect(shown()).toBe("/trip-photo/a.webp");
  expect(onPhone().getAttribute("src")).toBe("/trip-photo/a.webp");
  expect(row("SRI-A")).toContain("Its own photo");
  await press("Whole trip");
  expect(shown()).toBe("/trip-photo/trip.webp");

  answers.remove = () => {
    sent["crm/tripPhotos:listForJob"] = LIST;
    for (const listener of listeners) {
      listener();
    }
  };
  await press("More actions for the photo of SRI-A");
  await until(() => named("Use the trip's photo", '[role="menuitem"]'));
  await click(named("Use the trip's photo", '[role="menuitem"]'));
  await until(questionIsIn);
  const question = document.querySelector('[role="alertdialog"]');
  expect(question.textContent).toContain("Travellers in SRI-A then see the trip's photo.");
  expect(calls).toEqual([]);
});

test("without its own photo the phone shows what stands in, and the words name it", async () => {
  await open({ ...LIST, trip: null }, card({ path: "/images/destinations/kashmir.jpg" }));
  expect(onPhone().getAttribute("src")).toBe("/images/destinations/kashmir.jpg");
  expect(row("Whole trip")).toContain("Travellers see Citius's own photo of the destination.");
  await settled(() => {
    sent["crm/jobCards:getCommandCenter"] = card({ path: "/trip-photo/page.webp" });
    for (const listener of listeners) {
      listener();
    }
  });
  expect(row("SRI-B")).toContain("Uses the destination page's photo");
});
