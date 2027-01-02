import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import type { Id } from "@convex/_generated/dataModel";
import { ConvexError } from "convex/values";
import { JSDOM } from "jsdom";
import { act } from "react";
import {
  type BoothManagementState,
  type BoothSceneDraft,
  DEFAULT_BOOTH_SCENES,
  EMPTY_BOOTH_METRICS,
} from "@/lib/eventPhotoBooth/contracts";
import { questionIsIn, until } from "../portalTestWaits";
import type { EventPhotoBoothEditorProps } from "./EventPhotoBoothEditor";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/portal/event-photo-booth",
});
let Editor: typeof import("./EventPhotoBoothEditor").EventPhotoBoothEditor;
let ConfirmProvider: typeof import("../PortalConfirmDialog").PortalConfirmProvider;
let createRoot: typeof import("react-dom/client").createRoot;
const doNothing = () => undefined;
beforeAll(async () => {
  const requestFrame = (callback: () => void) => setTimeout(callback, 0);
  const cancelFrame = (id: ReturnType<typeof setTimeout>) => clearTimeout(id);
  const matchMedia = (query: string) => ({
    addEventListener: doNothing,
    addListener: doNothing,
    dispatchEvent: () => false,
    matches: query.includes("prefers-reduced-motion"),
    media: query,
    onchange: null,
    removeEventListener: doNothing,
    removeListener: doNothing,
  });
  Object.assign(dom.window, {
    cancelAnimationFrame: cancelFrame,
    matchMedia,
    requestAnimationFrame: requestFrame,
  });
  Object.assign(globalThis, {
    cancelAnimationFrame: cancelFrame,
    document: dom.window.document,
    Element: dom.window.Element,
    Event: dom.window.Event,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    KeyboardEvent: dom.window.KeyboardEvent,
    MouseEvent: dom.window.MouseEvent,
    MutationObserver: dom.window.MutationObserver,
    matchMedia,
    Node: dom.window.Node,
    PointerEvent: dom.window.MouseEvent,
    requestAnimationFrame: requestFrame,
    SVGElement: dom.window.SVGElement,
    window: dom.window,
  });
  ({ createRoot } = await import("react-dom/client"));
  ({ PortalConfirmProvider: ConfirmProvider } = await import("../PortalConfirmDialog"));
  ({ EventPhotoBoothEditor: Editor } = await import("./EventPhotoBoothEditor"));
});
afterAll(() => dom.window.close());
function management(canManageAssignments = false): BoothManagementState {
  const scenes = DEFAULT_BOOTH_SCENES.map((scene) => ({
    ...scene,
    artworkUrl: `/images/event-photo-booth/${scene.id}.webp`,
  }));
  return {
    availability: "closed",
    canManageAssignments,
    draftScenes: scenes,
    metrics: { ...EMPTY_BOOTH_METRICS },
    publishedScenes: scenes,
    revision: 0,
  };
}
async function mount(overrides: Partial<EventPhotoBoothEditorProps> = {}) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  let props: EventPhotoBoothEditorProps = {
    loadMoreStaff: () => undefined,
    publishScenes: async () => 2,
    saveDraftScenes: async () => 1,
    setAvailability: async () => null,
    setStaffAssignment: async () => null,
    staff: [],
    staffStatus: "Exhausted",
    state: management(),
    uploadArtwork: async () => ({
      artwork: { key: "bali", kind: "bundled" },
      artworkUrl: "/bali.webp",
    }),
    ...overrides,
  };
  const render = () =>
    act(async () =>
      root.render(
        <ConfirmProvider>
          <Editor {...props} />
        </ConfirmProvider>
      )
    );
  await render();
  return {
    button: (label: string) => {
      const button = [...container.querySelectorAll("button")].find(
        (item) => item.textContent?.trim() === label || item.getAttribute("aria-label") === label
      );
      if (!button) {
        throw new Error(`Missing button: ${label}`);
      }
      return button;
    },
    container,
    rerender: async (updates: Partial<EventPhotoBoothEditorProps>) => {
      props = { ...props, ...updates };
      await render();
    },
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}
const questionIsGone = () => !document.querySelector('[role="alertdialog"]');
async function answerAvailabilityConfirmation(answer: "cancel" | "confirm") {
  await until(questionIsIn);
  const dialog = document.querySelector('[role="alertdialog"]');
  if (!dialog) {
    throw new Error("Missing availability confirmation");
  }
  const target = dialog.querySelector<HTMLButtonElement>(
    answer === "confirm"
      ? '[data-testid="portal-confirm-submit"]'
      : '[data-testid="portal-confirm-cancel"]'
  );
  await act(async () => target?.click());
  await until(questionIsGone);
}
async function search(container: HTMLElement, value: string) {
  const input = container.querySelector<HTMLInputElement>('input[type="search"]');
  if (!input) {
    throw new Error("Missing staff search");
  }
  await act(() => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")?.set?.call(
      input,
      value
    );
    input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
}
async function enterEnglishName(container: HTMLElement, name: string) {
  const input = container.querySelector<HTMLInputElement>('input[maxlength="80"]');
  if (!input) {
    throw new Error("Missing English destination field");
  }
  await act(() => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")?.set?.call(
      input,
      name
    );
    input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
}
/** The shared select's button, found by its visible label. */
function picker(container: HTMLElement, label: string) {
  const fieldId = [...container.querySelectorAll("label")].find((item) =>
    item.textContent?.trim().startsWith(label)
  )?.htmlFor;
  return fieldId ? document.getElementById(fieldId) : null;
}
async function choose(container: HTMLElement, label: string, option: string) {
  const trigger = picker(container, label);
  if (!trigger) {
    throw new Error(`Missing select: ${label}`);
  }
  await act(async () =>
    trigger.dispatchEvent(new dom.window.MouseEvent("mousedown", { bubbles: true, button: 0 }))
  );
  const choice = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (item) => item.textContent?.trim() === option
  );
  if (!choice) {
    throw new Error(`Missing option: ${option}`);
  }
  await act(async () => choice.click());
}
async function applyTemplate(view: Awaited<ReturnType<typeof mount>>, template: string) {
  await act(async () => view.button("Choose destination template").click());
  await choose(view.container, "Destination template", template);
  await act(async () => view.button("Apply template").click());
}
async function enterHindiName(container: HTMLElement, name: string) {
  const input = container.querySelector<HTMLInputElement>('input[lang="hi"][maxlength="80"]');
  if (!input) {
    throw new Error("Missing Hindi destination field");
  }
  await act(() => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")?.set?.call(
      input,
      name
    );
    input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
}
async function customForm(view: Awaited<ReturnType<typeof mount>>) {
  await act(async () => view.button("Add destination").click());
  await act(async () => view.button("Create a new destination").click());
}
async function stageBackground(container: HTMLElement) {
  const input = container.querySelector<HTMLInputElement>(
    'input[aria-label="Destination background"]'
  );
  if (!input) {
    throw new Error("Missing destination background");
  }
  const file = new File(["image"], "background.jpg", { type: "image/jpeg" });
  Object.defineProperty(input, "files", { configurable: true, value: [file] });
  // jsdom does not populate the native file selection behind its validity API.
  Object.defineProperty(input, "validity", { configurable: true, value: { valid: true } });
  await act(async () => input.dispatchEvent(new dom.window.Event("change", { bubbles: true })));
  return { file, input };
}
async function preparedBackground() {
  const engine = await import("@/lib/eventPhotoBooth/imageEngine");
  const canvas = document.createElement("canvas");
  canvas.toBlob = (callback) => callback(new Blob(["prepared image"], { type: "image/jpeg" }));
  return spyOn(engine, "loadSourcePhoto").mockResolvedValue({ canvas, height: 100, width: 100 });
}
function destinationFields(container: HTMLElement) {
  return [...container.querySelectorAll<HTMLInputElement>("input[maxlength]")].map(
    (input) => input.value
  );
}
describe("Event Photo Booth staff editor", () => {
  test("custom creation validates required fields and cancels without any upload or draft change", async () => {
    let uploads = 0;
    const view = await mount({
      uploadArtwork: () => {
        uploads += 1;
        throw new Error("Unexpected upload");
      },
    });
    try {
      await customForm(view);
      expect(destinationFields(view.container)).toEqual(["", ""]);
      expect(view.container.querySelector("img")).toBeNull();
      expect(view.button("Next scene").disabled).toBe(true);
      expect(view.container.textContent).not.toContain("Use a template");
      await act(async () => view.button("Add new destination").click());
      expect(uploads).toBe(0);
      await enterEnglishName(view.container, "Hampi");
      await act(async () => view.button("Add new destination").click());
      expect(uploads).toBe(0);
      await enterHindiName(view.container, "हम्पी");
      await act(async () => view.button("Add new destination").click());
      expect(uploads).toBe(0);
      await stageBackground(view.container);
      const warning = new dom.window.Event("beforeunload", { cancelable: true });
      window.dispatchEvent(warning);
      expect(warning.defaultPrevented).toBe(true);
      await act(async () => view.button("Cancel adding destination").click());
      expect(document.activeElement).toBe(view.button("Add destination"));
      expect(destinationFields(view.container)[0]).toBe("Paris");
      expect(view.button("Save draft").disabled).toBe(true);
      expect(uploads).toBe(0);
      const clean = new dom.window.Event("beforeunload", { cancelable: true });
      window.dispatchEvent(clean);
      expect(clean.defaultPrevented).toBe(false);
    } finally {
      await view.unmount();
    }
  });
  test("custom upload failure preserves names and file for retry, then appends only the confirmed destination", async () => {
    const prepare = await preparedBackground();
    let uploads = 0;
    const saves: { expectedRevision: number; scenes: BoothSceneDraft[] }[] = [];
    const view = await mount({
      saveDraftScenes: (args) => {
        saves.push(args);
        return Promise.resolve(5);
      },
      uploadArtwork: () => {
        uploads += 1;
        if (uploads === 1) {
          return Promise.reject(new Error("Upload failed. Try again."));
        }
        // SAFETY: Local editor fixture ID never reaches a backend.
        return Promise.resolve({
          artwork: { id: "custom" as Id<"eventPhotoBoothArtwork">, kind: "upload" },
          artworkUrl: "/custom.webp",
        });
      },
    });
    try {
      await customForm(view);
      await enterEnglishName(view.container, "Hampi");
      await enterHindiName(view.container, "हम्पी");
      await choose(view.container, "Category", "Pilgrimage");
      const { input, file } = await stageBackground(view.container);
      const confirm = view.button("Add new destination");
      await act(async () => {
        confirm.click();
        confirm.click();
        await Promise.resolve();
      });
      expect(uploads).toBe(1);
      expect(view.container.querySelector('[role="alert"]')?.textContent).toBe(
        "Upload failed. Try again."
      );
      expect(destinationFields(view.container)).toEqual(["Hampi", "हम्पी"]);
      expect(input.files?.[0]).toBe(file);
      expect(document.activeElement).toBe(confirm);
      const state = management();
      state.draftScenes[0] = { ...state.draftScenes[0], title: { en: "Remote Paris", hi: "पेरिस" } };
      await view.rerender({ state: { ...state, revision: 4 } });
      expect(destinationFields(view.container)).toEqual(["Hampi", "हम्पी"]);
      expect(input.files?.[0]).toBe(file);
      await act(async () => view.button("Add new destination").click());
      expect(uploads).toBe(2);
      expect(destinationFields(view.container)).toEqual(["Hampi", "हम्पी", "", ""]);
      expect(view.container.textContent).toContain("Scene 7 of 7");
      await until(() => document.activeElement === picker(view.container, "Edit scene"));
      expect(document.activeElement).toBe(picker(view.container, "Edit scene"));
      expect(saves).toHaveLength(0);
      await act(async () => view.button("Save draft").click());
      expect(saves[0].expectedRevision).toBe(4);
      expect(saves[0].scenes[0].title.en).toBe("Remote Paris");
      expect(saves[0].scenes[6]).toMatchObject({
        artwork: { id: "custom", kind: "upload" },
        caption: { en: "", hi: "" },
        category: "pilgrimage",
        title: { en: "Hampi", hi: "हम्पी" },
        visible: true,
      });
      expect(saves[0].scenes[6].id).toStartWith("scene-");
    } finally {
      prepare.mockRestore();
      await view.unmount();
    }
  });
  test("a concurrent revision during custom creation stays blocked by the existing conflict protection", async () => {
    const prepare = await preparedBackground();
    let finish:
      | ((result: Awaited<ReturnType<EventPhotoBoothEditorProps["uploadArtwork"]>>) => void)
      | undefined;
    const view = await mount({
      uploadArtwork: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    });
    try {
      await customForm(view);
      await enterEnglishName(view.container, "Hampi");
      await enterHindiName(view.container, "हम्पी");
      await stageBackground(view.container);
      await act(async () => view.button("Add new destination").click());
      expect(view.container.textContent).toContain("Uploading background…");
      const state = management();
      state.draftScenes[0] = { ...state.draftScenes[0], title: { en: "Remote Paris", hi: "पेरिस" } };
      await view.rerender({ state: { ...state, revision: 1 } });
      // SAFETY: Local editor fixture ID never reaches a backend.
      await act(async () =>
        finish?.({
          artwork: { id: "custom" as Id<"eventPhotoBoothArtwork">, kind: "upload" },
          artworkUrl: "/custom.webp",
        })
      );
      expect(view.container.textContent).toContain("A newer draft is available");
      expect(view.button("Save draft").disabled).toBe(true);
      expect(destinationFields(view.container)[0]).toBe("Hampi");
      await act(async () => view.button("Discard edits and reload").click());
      expect(destinationFields(view.container)[0]).toBe("Remote Paris");
      expect(view.container.textContent).toContain("Scene 1 of 6");
    } finally {
      prepare.mockRestore();
      await view.unmount();
    }
  });
  test("browses scenes without changing order or dirty state, including hidden scenes", async () => {
    const state = management();
    state.draftScenes[1] = { ...state.draftScenes[1], visible: false };
    state.publishedScenes = state.draftScenes;
    const saves: BoothSceneDraft[][] = [];
    const view = await mount({
      saveDraftScenes: ({ scenes }) => {
        saves.push(scenes);
        return Promise.resolve(1);
      },
      state,
    });
    try {
      expect(view.button("Previous scene").disabled).toBe(true);
      await act(async () => view.button("Next scene").click());
      expect(destinationFields(view.container)[0]).toBe("Bali");
      expect(view.container.textContent).toContain("Scene 2 of 6");
      expect(view.button("Save draft").disabled).toBe(true);
      expect(
        view.container.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked
      ).toBe(false);
      await enterEnglishName(view.container, "Bali evening");
      await act(async () => view.button("Previous scene").click());
      expect(destinationFields(view.container)[0]).toBe("Paris");
      await act(async () => view.button("Next scene").click());
      expect(destinationFields(view.container)[0]).toBe("Bali evening");
      await choose(view.container, "Edit scene", "6. Kedarnath");
      expect(view.button("Next scene").disabled).toBe(true);
      await act(async () => view.button("Save draft").click());
      expect(saves[0].map((scene) => scene.id)).toEqual(
        DEFAULT_BOOTH_SCENES.map((scene) => scene.id)
      );
      expect(saves[0][1].title.en).toBe("Bali evening");
    } finally {
      await view.unmount();
    }
  });
  test("template browsing, Enter and cancellation cannot add, apply or save scenes", async () => {
    let saves = 0;
    const view = await mount({
      saveDraftScenes: () => {
        saves += 1;
        return Promise.resolve(1);
      },
    });
    try {
      await act(async () => view.button("Add destination").click());
      await act(async () => view.button("Use a template").click());
      expect(view.button("Add selected destination").disabled).toBe(true);
      await choose(view.container, "Destination template", "Kashi");
      const select = picker(view.container, "Destination template");
      const enter = new dom.window.KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: "Enter",
      });
      await act(() => select?.dispatchEvent(enter));
      expect(enter.defaultPrevented).toBe(false);
      const submit = new dom.window.Event("submit", { bubbles: true, cancelable: true });
      await act(() => view.container.querySelector("form")?.dispatchEvent(submit));
      expect(submit.defaultPrevented).toBe(true);
      expect(destinationFields(view.container)).toEqual([]);
      expect(view.button("Next scene").disabled).toBe(true);
      expect(view.button("Save draft").disabled).toBe(true);
      expect(view.container.textContent).toContain("Scene 1 of 6");
      await act(async () => view.button("Cancel adding destination").click());
      expect(document.activeElement).toBe(view.button("Add destination"));
      await act(async () => view.button("Choose destination template").click());
      await choose(view.container, "Destination template", "Bali");
      expect(destinationFields(view.container)[0]).toBe("Paris");
      await act(async () => view.button("Next scene").click());
      expect(picker(view.container, "Destination template")).toBeNull();
      await act(async () => view.button("Choose destination template").click());
      expect(view.button("Apply template").disabled).toBe(true);
      await act(async () => view.button("Cancel template change").click());
      expect(document.activeElement).toBe(view.button("Choose destination template"));
      expect(view.button("Save draft").disabled).toBe(true);
      expect(saves).toBe(0);
    } finally {
      await view.unmount();
    }
  });
  test("adds exactly one confirmed scene and enforces the 24-scene limit", async () => {
    const state = management();
    state.draftScenes = Array.from({ length: 23 }, (_, index) => ({
      ...state.draftScenes[0],
      id: `scene-${index}`,
    }));
    state.publishedScenes = state.draftScenes;
    const view = await mount({ state });
    try {
      await act(async () => view.button("Add destination").click());
      await act(async () => view.button("Use a template").click());
      await choose(view.container, "Destination template", "Ayodhya");
      const confirm = view.button("Add selected destination");
      await act(() => {
        confirm.click();
        confirm.click();
      });
      expect(view.container.textContent).toContain("Scene 24 of 24");
      expect(destinationFields(view.container)[0]).toBe("Ayodhya");
      expect(view.button("Add destination").disabled).toBe(true);
      expect(view.button("Next scene").disabled).toBe(true);
      expect(view.container.textContent).toContain("24-scene limit reached.");
      await until(() => document.activeElement === picker(view.container, "Edit scene"));
      expect(document.activeElement).toBe(picker(view.container, "Edit scene"));
    } finally {
      await view.unmount();
    }
  });
  test("reordering the current server scene preserves selection after the old scene is removed", async () => {
    const view = await mount();
    try {
      const state = management();
      await view.rerender({
        state: { ...state, draftScenes: state.draftScenes.slice(1), revision: 3 },
      });
      expect(destinationFields(view.container)[0]).toBe("Bali");
      await choose(view.container, "Display order", "4 of 5");
      expect(destinationFields(view.container)[0]).toBe("Bali");
      expect(picker(view.container, "Edit scene")?.textContent).toBe("4. Bali");
      expect(view.container.textContent).toContain("Scene 4 of 5");
    } finally {
      await view.unmount();
    }
  });
  test("a remote edit during upload retains the starting revision and requires conflict recovery", async () => {
    const engine = await import("@/lib/eventPhotoBooth/imageEngine");
    const canvas = document.createElement("canvas");
    canvas.toBlob = (callback) => callback(new Blob(["prepared image"], { type: "image/jpeg" }));
    const prepare = spyOn(engine, "loadSourcePhoto").mockResolvedValue({
      canvas,
      height: 100,
      width: 100,
    });
    let finishUpload:
      | ((result: Awaited<ReturnType<EventPhotoBoothEditorProps["uploadArtwork"]>>) => void)
      | undefined;
    const view = await mount({
      uploadArtwork: () =>
        new Promise((resolve) => {
          finishUpload = resolve;
        }),
    });
    try {
      const input = view.container.querySelector<HTMLInputElement>('input[type="file"]');
      if (!input) {
        throw new Error("Missing background upload");
      }
      Object.defineProperty(input, "files", {
        value: [new File(["image"], "scene.jpg", { type: "image/jpeg" })],
      });
      await act(async () => input.dispatchEvent(new dom.window.Event("change", { bubbles: true })));
      expect(view.container.textContent).toContain("Uploading background…");
      const state = management();
      state.draftScenes[0] = {
        ...state.draftScenes[0],
        title: { ...state.draftScenes[0].title, en: "Remote edited Paris" },
      };
      await view.rerender({ state: { ...state, revision: 1 } });
      await act(async () =>
        finishUpload?.({ artwork: { key: "bali", kind: "bundled" }, artworkUrl: "/bali.webp" })
      );
      expect(view.container.textContent).toContain("A newer draft is available");
      expect(view.button("Save draft").disabled).toBe(true);
      expect(destinationFields(view.container)[0]).toBe("Paris");
      await act(async () => view.button("Discard edits and reload").click());
      expect(destinationFields(view.container)[0]).toBe("Remote edited Paris");
      // The 160px card offers the 192px and 384px variants, so 2x screens stay sharp.
      expect(view.container.querySelector("picture source")?.getAttribute("srcset")).toBe(
        "/images/event-photo-booth/paris-192.webp 192w, /images/event-photo-booth/paris-384.webp 384w"
      );
      expect(view.container.querySelector("img")?.getAttribute("src")).toContain("paris-384.webp");
    } finally {
      prepare.mockRestore();
      await view.unmount();
    }
  });
  test("cancelled and invalid background uploads preserve artwork and draft fields", async () => {
    let uploads = 0;
    const view = await mount({
      uploadArtwork: () => {
        uploads += 1;
        throw new Error("Unexpected upload");
      },
    });
    try {
      const input = view.container.querySelector<HTMLInputElement>('input[type="file"]');
      if (!input) {
        throw new Error("Missing background upload");
      }
      await act(async () => input.dispatchEvent(new dom.window.Event("change", { bubbles: true })));
      expect(view.button("Save draft").disabled).toBe(true);
      Object.defineProperty(input, "files", {
        configurable: true,
        value: [new File(["not an image"], "bad.txt", { type: "text/plain" })],
      });
      await act(async () => input.dispatchEvent(new dom.window.Event("change", { bubbles: true })));
      expect(view.container.querySelector('[role="alert"]')?.textContent).toContain(
        "JPG, PNG or WebP"
      );
      expect(destinationFields(view.container)[0]).toBe("Paris");
      expect(
        view.container.querySelector('img[alt="Current background for Paris"]')?.getAttribute("src")
      ).toContain("paris-384.webp");
      expect(view.button("Save draft").disabled).toBe(true);
      expect(input.value).toBe("");
      expect(uploads).toBe(0);
    } finally {
      await view.unmount();
    }
  });
  test("saves draft fields without resolved artwork URLs and requires explicit publish", async () => {
    const saves: { expectedRevision: number; scenes: BoothSceneDraft[] }[] = [];
    const publishes: number[] = [];
    const view = await mount({
      publishScenes: ({ expectedRevision }) => {
        publishes.push(expectedRevision);
        return Promise.resolve(2);
      },
      saveDraftScenes: (args) => {
        saves.push(args);
        return Promise.resolve(1);
      },
    });
    try {
      await enterEnglishName(view.container, "Paris at sunset");
      expect(view.container.textContent).toContain("Unsaved changes");
      expect(view.button("Publish scenes").disabled).toBe(true);
      await act(async () => view.button("Save draft").click());
      expect(saves).toHaveLength(1);
      expect(saves[0].expectedRevision).toBe(0);
      expect(saves[0].scenes[0].title.en).toBe("Paris at sunset");
      expect(saves[0].scenes[0]).not.toHaveProperty("artworkUrl");
      expect(publishes).toHaveLength(0);
      await act(async () => view.button("Publish scenes").click());
      expect(publishes).toEqual([1]);
    } finally {
      await view.unmount();
    }
  });
  test("a refused save replaces the earlier saved announcement instead of sitting beside it", async () => {
    const view = await mount();
    const announcement = () =>
      view.container.querySelector('[role="status"][aria-atomic="true"]')?.textContent;
    try {
      await enterEnglishName(view.container, "Paris at sunset");
      await act(async () => view.button("Save draft").click());
      expect(announcement()).toBe("Draft saved. Publish to update the visitor page.");

      // A blank-looking name passes the field's `required` check but not the save check.
      await enterEnglishName(view.container, "   ");
      await act(async () => view.button("Save draft").click());

      expect(view.container.querySelector('[role="alert"]')?.textContent).toBe(
        "Every scene needs an English and Hindi destination name."
      );
      expect(announcement()).toBe("");
    } finally {
      await view.unmount();
    }
  });
  test("describes the publish button only while a publish hint is shown", async () => {
    const view = await mount();
    const hint = () => {
      const id = view.button("Publish scenes").getAttribute("aria-describedby");
      return id ? document.getElementById(id)?.textContent : null;
    };
    try {
      expect(hint()).toBeNull();
      await enterEnglishName(view.container, "Paris at sunset");
      expect(hint()).toBe("Save your draft first; publishing shows it to guests.");
      await act(async () => view.button("Save draft").click());
      expect(hint()).toBe("Publishing shows the saved draft to guests.");
      expect(view.button("Publish scenes").disabled).toBe(false);
      await act(async () => view.button("Publish scenes").click());
      const published = management();
      published.draftScenes[0] = {
        ...published.draftScenes[0],
        title: { ...published.draftScenes[0].title, en: "Paris at sunset" },
      };
      published.publishedScenes = published.draftScenes;
      published.revision = 2;
      await view.rerender({ state: published });
      expect(hint()).toBeNull();
      expect(view.container.textContent).not.toContain("Publishing shows");
    } finally {
      await view.unmount();
    }
  });
  test("changes Paris to Kashi in both languages, category and the saved draft", async () => {
    const saves: BoothSceneDraft[][] = [];
    const view = await mount({
      saveDraftScenes: ({ scenes }) => {
        saves.push(scenes);
        return Promise.resolve(1);
      },
    });
    try {
      await applyTemplate(view, "Kashi");
      expect(destinationFields(view.container)).toEqual([
        "Kashi",
        "काशी",
        "Uttar Pradesh, India",
        "उत्तर प्रदेश, भारत",
      ]);
      expect(view.button("Publish scenes").disabled).toBe(true);
      await act(async () => view.button("Save draft").click());
      expect(saves[0][0]).toMatchObject({
        artwork: { key: "kashi", kind: "bundled" },
        caption: { en: "Uttar Pradesh, India", hi: "उत्तर प्रदेश, भारत" },
        category: "pilgrimage",
        id: "paris",
        title: { en: "Kashi", hi: "काशी" },
      });
      expect(saves[0][0]).not.toHaveProperty("artworkUrl");
      await choose(view.container, "Edit scene", "2. Bali");
      expect(destinationFields(view.container)[0]).toBe("Bali");
      await choose(view.container, "Edit scene", "1. Kashi");
      expect(destinationFields(view.container)[0]).toBe("Kashi");
    } finally {
      await view.unmount();
    }
  });
  test("repairs stock text from a saved artwork-only change and keeps custom text", async () => {
    const state = management();
    state.draftScenes[0] = {
      ...state.draftScenes[0],
      artwork: { key: "kashi", kind: "bundled" },
      artworkUrl: "/kashi.webp",
      caption: { en: "Our family trip", hi: "फ्रांस" },
      visible: false,
    };
    const view = await mount({ state });
    try {
      expect(destinationFields(view.container)[0]).toBe("Paris");
      await applyTemplate(view, "Kashi");
      expect(destinationFields(view.container)).toEqual([
        "Kashi",
        "काशी",
        "Our family trip",
        "उत्तर प्रदेश, भारत",
      ]);
      expect(
        view.container.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked
      ).toBe(false);
      expect(picker(view.container, "Edit scene")?.textContent).toBe("1. Kashi (hidden)");
      await enterEnglishName(view.container, "A special destination");
      await applyTemplate(view, "Ayodhya");
      expect(destinationFields(view.container)).toEqual([
        "A special destination",
        "अयोध्या",
        "Our family trip",
        "उत्तर प्रदेश, भारत",
      ]);
    } finally {
      await view.unmount();
    }
  });
  test("loads current server scenes and adds the chosen destination without assuming Paris", async () => {
    const state = management();
    state.draftScenes = [state.draftScenes[3]];
    const saves: BoothSceneDraft[][] = [];
    const view = await mount({
      saveDraftScenes: ({ scenes }) => {
        saves.push(scenes);
        return Promise.resolve(1);
      },
      state,
    });
    try {
      expect(destinationFields(view.container)[0]).toBe("Kashi");
      await act(async () => view.button("Add destination").click());
      await act(async () => view.button("Use a template").click());
      await choose(view.container, "Destination template", "Kedarnath");
      await act(async () => view.button("Add selected destination").click());
      expect(destinationFields(view.container)).toEqual([
        "Kedarnath",
        "केदारनाथ",
        "Uttarakhand, India",
        "उत्तराखंड, भारत",
      ]);
      await act(async () => view.button("Save draft").click());
      expect(saves[0]).toHaveLength(2);
      expect(saves[0][1]).toMatchObject({
        artwork: { key: "kedarnath", kind: "bundled" },
        category: "pilgrimage",
      });
      expect(saves[0][1].id).not.toBe("kashi");
      await view.rerender({
        state: { ...state, draftScenes: [state.publishedScenes[1]], revision: 5 },
      });
      expect(destinationFields(view.container)[0]).toBe("Bali");
    } finally {
      await view.unmount();
    }
  });
  test("selecting uploaded scenes preserves their artwork and custom metadata", async () => {
    const state = management();
    state.draftScenes[1] = {
      ...state.draftScenes[1],
      // SAFETY: Fixture-only ID never reaches the backend.
      artwork: { id: "custom" as Id<"eventPhotoBoothArtwork">, kind: "upload" },
      artworkUrl: "/custom.webp",
      caption: { en: "Beach day", hi: "समुद्र तट" },
      title: { en: "Goa", hi: "गोवा" },
    };
    const saves: BoothSceneDraft[][] = [];
    const view = await mount({
      saveDraftScenes: ({ scenes }) => {
        saves.push(scenes);
        return Promise.resolve(1);
      },
      state,
    });
    try {
      await choose(view.container, "Edit scene", "2. Goa");
      expect(destinationFields(view.container)).toEqual(["Goa", "गोवा", "Beach day", "समुद्र तट"]);
      await enterEnglishName(view.container, "Goa evening");
      await choose(view.container, "Edit scene", "1. Paris");
      await choose(view.container, "Edit scene", "2. Goa evening");
      await act(async () => view.button("Save draft").click());
      expect(saves[0][1]).toMatchObject({
        artwork: { id: "custom", kind: "upload" },
        title: { en: "Goa evening", hi: "गोवा" },
      });
    } finally {
      await view.unmount();
    }
  });
  test("keeps edits after revision conflict and only discards them on explicit reload", async () => {
    const view = await mount({
      saveDraftScenes: () => Promise.reject(new Error("REVISION_CONFLICT")),
    });
    try {
      await enterEnglishName(view.container, "My unsaved Paris");
      await act(async () => view.button("Save draft").click());
      expect(view.container.querySelector('[role="alert"]')?.textContent).toContain(
        "Your edits are kept"
      );
      await view.rerender({ state: { ...management(), revision: 4 } });
      expect(view.container.querySelector<HTMLInputElement>('input[maxlength="80"]')?.value).toBe(
        "My unsaved Paris"
      );
      expect(view.button("Save draft").disabled).toBe(true);
      await act(async () => view.button("Discard edits and reload").click());
      expect(view.container.querySelector<HTMLInputElement>('input[maxlength="80"]')?.value).toBe(
        "Paris"
      );
    } finally {
      await view.unmount();
    }
  });
  test("keeps its own words when the person's event access has changed", async () => {
    const view = await mount({
      saveDraftScenes: () => Promise.reject(new ConvexError("FORBIDDEN")),
    });
    try {
      await enterEnglishName(view.container, "My draft");
      await act(async () => view.button("Save draft").click());
      expect(view.container.querySelector('[role="alert"]')?.textContent).toBe(
        "Your event access has changed. Ask an Admin or Director to check it."
      );
    } finally {
      await view.unmount();
    }
  });
  test("says in words that saving failed when the server sends a code without a sentence", async () => {
    const view = await mount({
      saveDraftScenes: () => Promise.reject(new ConvexError("SOME_NEW_CODE")),
    });
    try {
      await enterEnglishName(view.container, "My draft");
      await act(async () => view.button("Save draft").click());
      expect(view.container.querySelector('[role="alert"]')?.textContent).toBe(
        "The change could not be saved. Your edits are still on this page. Keep it open and try again."
      );
    } finally {
      await view.unmount();
    }
  });
  test("explains why the booth cannot open without losing the current draft", async () => {
    const view = await mount({
      setAvailability: () => Promise.reject(new ConvexError("NO_VISIBLE_SCENES")),
    });
    try {
      await enterEnglishName(view.container, "My draft");
      await act(async () => view.button("Open booth").click());
      await answerAvailabilityConfirmation("confirm");
      expect(view.container.querySelector('[role="alert"]')?.textContent).toBe(
        "Show at least one scene and publish it before opening the booth."
      );
      expect(destinationFields(view.container)[0]).toBe("My draft");
      expect(view.button("Save draft").disabled).toBe(false);
    } finally {
      await view.unmount();
    }
  });
  test("opens and closes manually and excludes assignment controls for event operators", async () => {
    const availability: string[] = [];
    const view = await mount({
      setAvailability: (args) => {
        availability.push(args.availability);
        return Promise.resolve(null);
      },
    });
    try {
      expect(view.container.textContent).not.toContain("Event staff access");
      expect(view.container.querySelector('input[type="datetime-local"]')).toBeNull();
      await act(async () => view.button("Open booth").click());
      await answerAvailabilityConfirmation("confirm");
      await view.rerender({ state: { ...management(), availability: "open" } });
      await act(async () => view.button("Close booth").click());
      await answerAvailabilityConfirmation("confirm");
      expect(availability).toEqual(["open", "closed"]);
      expect(view.container.textContent).toContain("Share attempts");
      expect(view.container.textContent).toContain("These count presses, not people");
    } finally {
      await view.unmount();
    }
  });
  test("asks before opening or closing, starts on Cancel, and Escape or Cancel change nothing", async () => {
    const availability: string[] = [];
    const view = await mount({
      setAvailability: (args) => {
        availability.push(args.availability);
        return Promise.resolve(null);
      },
    });
    try {
      const opener = view.button("Open booth");
      opener.focus();
      await act(async () => opener.click());
      await until(questionIsIn);
      const dialog = document.querySelector('[role="alertdialog"]');
      expect(dialog?.textContent).toContain("Open the booth?");
      expect(dialog?.textContent).toContain("Anyone with the booth link can create photos");
      expect(document.activeElement).toBe(
        document.querySelector('[data-testid="portal-confirm-cancel"]')
      );
      await act(() => {
        document.dispatchEvent(
          new dom.window.KeyboardEvent("keydown", { bubbles: true, key: "Escape" })
        );
      });
      await until(() => questionIsGone() && document.activeElement === view.button("Open booth"));
      expect(document.querySelector('[role="alertdialog"]')).toBeNull();
      expect(document.activeElement).toBe(view.button("Open booth"));

      await act(async () => view.button("Open booth").click());
      await answerAvailabilityConfirmation("cancel");
      expect(availability).toEqual([]);

      await view.rerender({ state: { ...management(), availability: "open" } });
      await act(async () => view.button("Close booth").click());
      await until(questionIsIn);
      expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
        "can't create new photos"
      );
      await act(() => {
        document.dispatchEvent(
          new dom.window.KeyboardEvent("keydown", { bubbles: true, key: "Escape" })
        );
      });
      await until(questionIsGone);
      expect(availability).toEqual([]);
    } finally {
      await view.unmount();
    }
  });
  test("shows the status and event totals before the scene editor", async () => {
    const view = await mount();
    try {
      const headings = [...view.container.querySelectorAll("h2, h3")].map(
        (heading) => heading.textContent
      );
      expect(headings.slice(0, 3)).toEqual([
        "Event Photo Booth",
        "Event totals",
        "Destination scenes",
      ]);
    } finally {
      await view.unmount();
    }
  });
  test("lists assigned staff first and finds everyone else by search", async () => {
    const person = (id: string, name: string, roles: string[], assigned = false) => ({
      active: true,
      assigned,
      // SAFETY: Controlled staff DTO IDs stay inside this editor fixture; no backend call is made.
      id: id as Id<"staffUsers">,
      name,
      roles,
    });
    const view = await mount({
      staff: [
        person("asha", "Asha Admin", ["Admin"]),
        person("anil", "Anil Kumar", ["Sales"]),
        person("kavya", "Kavya Reddy", ["Operations"], true),
      ],
      staffStatus: "CanLoadMore",
      state: management(true),
    });
    try {
      const assignedList = view.container.querySelector("h3 + ul");
      expect(assignedList?.textContent).toContain("Kavya Reddy");
      expect(assignedList?.textContent).not.toContain("Anil Kumar");
      expect(view.container.textContent).not.toContain("Anil Kumar");
      expect(view.button("Remove access for Kavya Reddy").disabled).toBe(false);
      // Nobody is listed before a search, so the count is what a press on Load more staff changes.
      expect(view.container.textContent).toContain("3 staff loaded so far.");

      await search(view.container, "sales");
      expect(view.button("Give access to Anil Kumar").disabled).toBe(false);
      expect(view.container.textContent).not.toContain("Asha Admin");
      await search(view.container, "admin");
      expect(view.container.textContent).toContain("Automatic access");
      await search(view.container, "nobody");
      expect(view.container.textContent).toContain("Load more staff to search everyone");
      expect(view.button("Load more staff")).toBeDefined();
    } finally {
      await view.unmount();
    }
  });
  test("allows authorized assignment changes and never grants inactive staff new access", async () => {
    const calls: { staffId: string; assigned: boolean }[] = [];
    const staff = [
      {
        active: true,
        assigned: false,
        // SAFETY: Controlled staff DTO IDs stay inside this editor fixture; no backend call is made.
        id: "active" as Id<"staffUsers">,
        name: "Active Operator",
        roles: ["Sales"],
      },
      {
        active: false,
        assigned: false,
        // SAFETY: Controlled staff DTO IDs stay inside this editor fixture; no backend call is made.
        id: "inactive" as Id<"staffUsers">,
        name: "Inactive Operator",
        roles: ["Sales"],
      },
      {
        active: false,
        assigned: true,
        // SAFETY: Controlled staff DTO IDs stay inside this editor fixture; no backend call is made.
        id: "revokable" as Id<"staffUsers">,
        name: "Former Operator",
        roles: ["Sales"],
      },
    ];
    const view = await mount({
      setStaffAssignment: (args) => {
        calls.push(args);
        return Promise.resolve(null);
      },
      staff,
      state: management(true),
    });
    try {
      await search(view.container, "operator");
      expect(view.button("Give access to Inactive Operator").disabled).toBe(true);
      await act(async () => view.button("Give access to Active Operator").click());
      await act(async () => view.button("Remove access for Former Operator").click());
      expect(calls).toEqual([
        { assigned: true, staffId: "active" },
        { assigned: false, staffId: "revokable" },
      ]);
      await view.rerender({ state: management(false) });
      expect(view.container.textContent).not.toContain("Event staff access");
    } finally {
      await view.unmount();
    }
  });
  test("reorders and hides scenes without publishing them", async () => {
    const saves: BoothSceneDraft[][] = [];
    const view = await mount({
      saveDraftScenes: ({ scenes }) => {
        saves.push(scenes);
        return Promise.resolve(1);
      },
    });
    try {
      await choose(view.container, "Display order", "2 of 6");
      expect(destinationFields(view.container)[0]).toBe("Paris");
      expect(view.container.textContent).toContain("Scene 2 of 6");
      await act(async () =>
        view.container.querySelector<HTMLInputElement>('input[type="checkbox"]')?.click()
      );
      await act(async () => view.button("Save draft").click());
      expect(saves[0][0].id).toBe("bali");
      expect(saves[0][1].id).toBe("paris");
      expect(saves[0][1].visible).toBe(false);
    } finally {
      await view.unmount();
    }
  });
});
