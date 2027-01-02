import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { aMoment, until } from "@/components/portal/portalTestWaits";
import { DEFAULT_BOOTH_SCENES } from "@/lib/eventPhotoBooth/contracts";
import { DEFAULT_TRANSFORM } from "@/lib/eventPhotoBooth/imageGeometry";
import type { useBoothEditor } from "./useBoothEditor";

const dom = new JSDOM("<!doctype html><html><body></body></html>");
let useEditor: typeof useBoothEditor;
let createRoot: typeof import("react-dom/client").createRoot;
let failArtwork = false;
let failEncoding = false;
let failSource = false;
let heldArtwork: ((image: HTMLImageElement) => void) | null = null;
let holdArtwork = false;
let heldSource: (() => void) | null = null;
let holdSource = false;
let renderCount = 0;
let encodeCount = 0;
let lastDrawnX = 0;
/** The pause before a photo is encoded, held so a slow machine cannot end it between two inputs. */
let heldPauses: Map<object, () => void> | null = null;
const { clearTimeout: stopTimer, setTimeout: startTimer } = globalThis;
const scenes = DEFAULT_BOOTH_SCENES.map((scene) => ({
  ...scene,
  artworkUrl: `/images/event-photo-booth/${scene.id}.webp`,
}));
const EXPORT_PAUSE_MS = 200;
const metrics = { flush: () => undefined, record: () => undefined };

beforeAll(async () => {
  Object.assign(globalThis, {
    cancelAnimationFrame: stopTimer,
    clearTimeout: (timer: ReturnType<typeof setTimeout>) => {
      heldPauses?.delete(timer);
      stopTimer(timer);
    },
    document: dom.window.document,
    IS_REACT_ACT_ENVIRONMENT: true,
    requestAnimationFrame: (callback: FrameRequestCallback) => startTimer(callback, 0),
    setTimeout: (callback: () => void, delay?: number) => {
      if (!(heldPauses && delay === EXPORT_PAUSE_MS)) {
        return startTimer(callback, delay);
      }
      const pause = {};
      heldPauses.set(pause, callback);
      return pause;
    },
    window: dom.window,
  });
  Object.defineProperty(document, "fonts", { value: { ready: Promise.resolve() } });
  mock.module("@/lib/eventPhotoBooth/imageEngine", () => ({
    exportBoothPhoto: () => {
      encodeCount += 1;
      if (failEncoding) {
        return Promise.reject(new Error("No picture came out"));
      }
      return Promise.resolve(new Blob([String(lastDrawnX)], { type: "image/png" }));
    },
    loadBoothArtwork: () => {
      if (failArtwork) {
        return Promise.reject(new Error("Artwork unavailable"));
      }
      if (holdArtwork) {
        // Deliberately ignore AbortSignal: the editor must also reject late completions.
        return new Promise<HTMLImageElement>((resolve) => {
          heldArtwork = resolve;
        });
      }
      return Promise.resolve(document.createElement("img"));
    },
    loadSourcePhoto: async () => {
      if (failSource) {
        throw new Error("Not a photo");
      }
      if (holdSource) {
        // Deliberately ignore AbortSignal: losing access must also reject late completions.
        await new Promise<void>((resolve) => {
          heldSource = resolve;
        });
      }
      return { canvas: document.createElement("canvas"), height: 400, width: 300 };
    },
    releaseBoothPhoto: () => undefined,
    renderBoothPhoto: (options: { canvas: HTMLCanvasElement; transform: { x: number } }) => {
      renderCount += 1;
      lastDrawnX = options.transform.x;
      return options.canvas;
    },
  }));
  ({ createRoot } = await import("react-dom/client"));
  ({ useBoothEditor: useEditor } = await import("./useBoothEditor"));
});
afterAll(() => {
  Object.assign(globalThis, { clearTimeout: stopTimer, setTimeout: startTimer });
  mock.restore();
  dom.window.close();
});

test("Live placement defers export; failed or cancelled replacements retain the last usable file", async () => {
  let editor: ReturnType<typeof useBoothEditor> | undefined;
  function current() {
    if (!editor) {
      throw new Error("Editor has not mounted");
    }
    return editor;
  }
  const options: Parameters<typeof useBoothEditor>[0] = {
    canParticipate: true,
    format: "portrait",
    language: "en",
    metrics,
    mode: "frame",
    scene: scenes[0],
    transform: DEFAULT_TRANSFORM,
  };
  function Harness() {
    editor = useEditor(options);
    return <canvas ref={editor.previewCanvas} />;
  }
  const root = createRoot(document.createElement("div"));
  await act(() => root.render(<Harness />));
  await act(() => current().selectPhoto(new File(["photo"], "photo.jpg")));
  await until(() => current().ready !== null);
  const original = current().ready;
  expect(original?.destination).toBe("Paris");
  expect(original?.format).toBe("portrait");

  // Rapid placement changes redraw the same canvas without encoding every input.
  const canvas = current().previewCanvas.current;
  const initialEncodes = encodeCount;
  heldPauses = new Map();
  for (let step = 1; step <= 5; step += 1) {
    options.transform = { ...DEFAULT_TRANSFORM, x: step / 10 };
    // biome-ignore lint/performance/noAwaitInLoops: exercise successive user input before export settles.
    await act(() => root.render(<Harness />));
    await until(() => lastDrawnX === step / 10);
    expect(current().previewCanvas.current).toBe(canvas);
    expect(current().canExport).toBe(false);
    expect(lastDrawnX).toBe(step / 10);
    expect(encodeCount).toBe(initialEncodes);
  }
  // Each input dropped the pause before it, so one photo is left to encode.
  const [encode, ...earlier] = heldPauses.values();
  heldPauses = null;
  expect(earlier).toEqual([]);
  await act(() => encode?.());
  await until(() => current().canExport);
  expect(current().canExport).toBe(true);
  expect(encodeCount).toBe(initialEncodes + 1);
  expect(await current().ready?.file.text()).toBe("0.5");
  const adjusted = current().ready;

  failArtwork = true;
  options.scene = scenes[3];
  options.format = "story";
  await act(() => root.render(<Harness />));
  await until(() => current().error);
  expect(current().error).toBe("renderError");
  expect(current().ready).toBe(adjusted);
  expect(current().previousResult).toBe(true);
  expect(current().busy).toBe(false);

  failArtwork = false;
  holdArtwork = true;
  options.scene = scenes[4];
  await act(() => root.render(<Harness />));
  await until(() => heldArtwork !== null);
  expect(current().rendering).toBe(true);
  expect(current().busy).toBe(true);
  const beforeCancel = renderCount;
  await act(() => current().cancel());
  expect(current().busy).toBe(false);
  expect(current().rendering).toBe(false);
  expect(current().phase).toBe("cancelled");
  expect(current().ready).toBe(adjusted);
  expect(current().hasPhoto).toBe(true);
  await act(() => {
    heldArtwork?.(document.createElement("img"));
  });
  expect(renderCount).toBe(beforeCancel);
  expect(current().ready).toBe(adjusted);

  holdArtwork = false;
  await act(() => current().retryPreview());
  await until(() => current().ready?.destination === "Ayodhya");
  expect(current().ready?.destination).toBe("Ayodhya");
  expect(current().ready?.format).toBe("story");
  expect(current().previousResult).toBe(false);
  expect(current().ready?.file).not.toBe(original?.file);

  // Renaming a published scene changes the export name, not its stable metrics identity.
  options.scene = { ...scenes[3], id: "paris" };
  await act(() => root.render(<Harness />));
  await until(() => current().ready?.sceneId === "paris");
  expect(current().ready?.file.name).toBe("citius-kashi-story.png");
  expect(current().ready?.sceneId).toBe("paris");
  options.scene = { ...options.scene, title: { en: "../../", hi: "काशी" } };
  await act(() => root.render(<Harness />));
  await until(() => current().ready?.file.name !== "citius-kashi-story.png");
  expect(current().ready?.file.name).toBe("citius-destination-story.png");

  heldArtwork = null;
  holdArtwork = true;
  options.scene = scenes[5];
  await act(() => root.render(<Harness />));
  await until(() => heldArtwork !== null);
  await act(() => current().reset());
  await act(() => {
    heldArtwork?.(document.createElement("img"));
  });
  expect(current().ready).toBeNull();
  expect(current().hasPhoto).toBe(false);
  expect(current().busy).toBe(false);
  await act(() => root.unmount());
});

test("Losing access mid-operation clears progress, rejects late completions, and reopens idle", async () => {
  failArtwork = false;
  holdArtwork = false;
  let editor: ReturnType<typeof useBoothEditor> | undefined;
  function current() {
    if (!editor) {
      throw new Error("Editor has not mounted");
    }
    return editor;
  }
  const options: Parameters<typeof useBoothEditor>[0] = {
    canParticipate: true,
    format: "portrait",
    language: "en",
    metrics,
    mode: "frame",
    scene: scenes[0],
    transform: DEFAULT_TRANSFORM,
  };
  function Harness() {
    editor = useEditor(options);
    return <canvas ref={editor.previewCanvas} />;
  }
  const root = createRoot(document.createElement("div"));
  await act(() => root.render(<Harness />));

  holdSource = true;
  await act(() => {
    current().selectPhoto(new File(["photo"], "photo.jpg"));
  });
  expect(current().phase).toBe("loading");
  expect(current().busy).toBe(true);

  options.canParticipate = false;
  await act(() => root.render(<Harness />));
  expect(current().phase).toBeNull();
  expect(current().busy).toBe(false);
  expect(current().rendering).toBe(false);

  holdSource = false;
  await act(() => {
    heldSource?.();
  });
  await aMoment();
  expect(current().hasPhoto).toBe(false);
  expect(current().ready).toBeNull();

  options.canParticipate = true;
  await act(() => root.render(<Harness />));
  expect(current().phase).toBeNull();
  expect(current().busy).toBe(false);
  await act(() => current().selectPhoto(new File(["photo"], "photo.jpg")));
  await until(() => current().ready !== null);
  expect(current().hasPhoto).toBe(true);
  expect(current().ready?.destination).toBe("Paris");
  await act(() => root.unmount());
});

test("a file that is no photo, and a picture that cannot be made, are both said and can be tried again", async () => {
  let editor: ReturnType<typeof useBoothEditor> | undefined;
  const look = () => ({ busy: editor?.busy, error: editor?.error });
  function Harness() {
    editor = useEditor({
      canParticipate: true,
      format: "portrait",
      language: "en",
      metrics,
      mode: "frame",
      scene: scenes[0],
      transform: DEFAULT_TRANSFORM,
    });
    return <canvas ref={editor.previewCanvas} />;
  }
  const root = createRoot(document.createElement("div"));
  await act(() => root.render(<Harness />));

  failSource = true;
  await act(() => editor?.selectPhoto(new File(["words"], "notes.txt")));
  await until(() => editor?.error);
  expect(look()).toEqual({ busy: false, error: "uploadError" });

  failSource = false;
  failEncoding = true;
  await act(() => editor?.selectPhoto(new File(["photo"], "photo.jpg")));
  await until(() => editor?.error === "renderError");
  expect(look()).toEqual({ busy: false, error: "renderError" });

  failEncoding = false;
  await act(() => editor?.retryPreview());
  await until(() => editor?.ready !== null);
  expect(editor?.ready?.destination).toBe("Paris");
  expect(look()).toEqual({ busy: false, error: null });
  await act(() => root.unmount());
});
