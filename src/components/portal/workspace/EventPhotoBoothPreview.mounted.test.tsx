import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { DEFAULT_BOOTH_SCENES } from "@/lib/eventPhotoBooth/contracts";
// biome-ignore lint/performance/noNamespaceImport: spyOn needs the module to stand in for drawing.
import * as engine from "@/lib/eventPhotoBooth/imageEngine";
import { until } from "../portalTestWaits";
import { EventPhotoBoothPreview } from "./EventPhotoBoothPreview";

const dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });

beforeAll(() => {
  class OnScreen {
    report: (entries: { isIntersecting: boolean }[]) => void;
    constructor(report: OnScreen["report"]) {
      this.report = report;
    }
    observe() {
      this.report([{ isIntersecting: true }]);
    }
    disconnect() {
      this.report = () => undefined;
    }
  }
  Object.assign(dom.window, { IntersectionObserver: OnScreen });
  Object.assign(dom.window.document, { fonts: { ready: Promise.resolve() } });
  Object.assign(globalThis, {
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    IntersectionObserver: OnScreen,
    IS_REACT_ACT_ENVIRONMENT: true,
    MutationObserver: dom.window.MutationObserver,
    Node: dom.window.Node,
    window: dom.window,
  });
});
afterAll(() => dom.window.close());

test("Every press on Reload previews shows that it reloads, and then that it did", async () => {
  const image = dom.window.document.createElement("img");
  const artwork = spyOn(engine, "loadBoothArtwork").mockResolvedValue(image);
  const logo = spyOn(engine, "loadBoothLogo").mockResolvedValue(image);
  const render = spyOn(engine, "renderBoothPhoto").mockImplementation(
    ({ canvas }) => canvas ?? document.createElement("canvas")
  );
  const [first] = DEFAULT_BOOTH_SCENES;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  if (!first) {
    throw new Error("The booth has no scenes");
  }
  const scene = { ...first, artworkUrl: "/images/event-photo-booth/one.webp" };
  const reload = () =>
    [...container.querySelectorAll("button")].find((button) =>
      button.textContent?.startsWith("Reload")
    );
  const status = () => container.querySelector('p[role="status"]')?.textContent;
  const drawings = () => render.mock.calls.length;
  try {
    await act(async () => root.render(<EventPhotoBoothPreview scene={scene} />));
    await until(() => drawings() === 2);
    // Opening the page is not a reload.
    expect(status()).toBe("");

    for (const drawn of [4, 6]) {
      // biome-ignore lint/performance/noAwaitInLoops: the second press follows the first.
      await act(async () => reload()?.click());
      expect(reload()?.textContent).toBe("Reloading…");
      expect(status()).toBe("");
      await until(() => status() !== "");
      expect(status()).toBe("Previews reloaded.");
      expect(reload()?.textContent).toBe("Reload previews");
      expect(drawings()).toBe(drawn);
    }

    // The next edit is news of its own, and undoing it does not bring the old news back.
    const edited = { ...scene, title: { ...scene.title, en: "Paris by night" } };
    await act(async () => root.render(<EventPhotoBoothPreview scene={edited} />));
    expect(status()).toBe("");
    await act(async () => root.render(<EventPhotoBoothPreview scene={scene} />));
    expect(status()).toBe("");
  } finally {
    await act(async () => root.unmount());
    container.remove();
    for (const spy of [artwork, logo, render]) {
      spy.mockRestore();
    }
  }
});
