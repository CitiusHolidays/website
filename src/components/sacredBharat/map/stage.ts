import type { StillParts } from "./drawingStill";
import type { LampMap } from "./lampMap";
import type { DrawingTrouble, LampDrawing } from "./types";

/*
 * Decides how a map is painted. Every map starts as a still picture, which is small and quick.
 * The big maps change to the live 3D scene once it has arrived, if this browser can draw it.
 * Only one live scene exists: it moves from screen to screen, and goes when the game is left.
 */

/** Long enough for the page's own text and buttons to be painted and pressable first. */
const PAINT_FIRST_MS = 30;

interface LiveScene {
  drawing: LampDrawing;
  holder: LampMap | null;
  onTrouble: (trouble: DrawingTrouble) => void;
}

let live: LiveScene | null = null;
/** Once the live scene has failed on this device, it is not tried again until the page reloads. */
let isLiveRuledOut = false;
/** Counts how often the game was left, so that a scene that arrives too late is not opened. */
let timesLeft = 0;
let stillParts: Promise<StillParts> | null = null;

const afterPaint = () =>
  new Promise<void>((resolve) => {
    requestAnimationFrame(() => setTimeout(resolve, PAINT_FIRST_MS));
  });

async function openLiveScene(lampCount: number): Promise<LiveScene | null> {
  const visit = timesLeft;
  await afterPaint();
  const { canDraw3d, createDrawing3d, loadSceneParts } = await import("./drawing3d");
  if (!canDraw3d()) {
    isLiveRuledOut = true;
    return null;
  }
  const parts = await loadSceneParts();
  if (live || visit !== timesLeft) {
    return live;
  }
  const drawing = createDrawing3d(parts, lampCount, (trouble) => scene.onTrouble(trouble));
  const scene: LiveScene = { drawing, holder: null, onTrouble: () => undefined };
  live = scene;
  await drawing.warmUp();
  return live === scene ? scene : null;
}

async function openStill() {
  const { createDrawingStill, loadStillParts } = await import("./drawingStill");
  stillParts ??= loadStillParts();
  try {
    return createDrawingStill(await stillParts);
  } catch (error) {
    // The next map asks for the pictures again.
    stillParts = null;
    throw error;
  }
}

/** Paints a map, and keeps it painted whatever happens to the live scene. Answers with a way to stop. */
export function dress(map: LampMap, { isLive, lampCount }: { isLive: boolean; lampCount: number }) {
  let isDone = false;
  let still: LampDrawing | null = null;

  const paintStill = async () => {
    const drawing = await openStill();
    if (isDone || live?.holder === map) {
      drawing.dispose();
      return;
    }
    still = drawing;
    map.paintWith(drawing);
  };
  const letGo = () => {
    if (live?.holder === map) {
      live.holder = null;
    }
  };
  const onTrouble = (trouble: DrawingTrouble) => {
    if (trouble === "slow") {
      map.calmDown();
      return;
    }
    isLiveRuledOut = true;
    letGo();
    closeStage();
    paintStill().catch(() => undefined);
  };
  const paintLive = (scene: LiveScene) => {
    if (isDone) {
      return;
    }
    scene.holder = map;
    scene.onTrouble = onTrouble;
    map.paintWith(scene.drawing);
    still?.dispose();
    still = null;
  };

  const goLive = async () => {
    const scene = isLiveRuledOut ? null : (live ?? (await openLiveScene(lampCount)));
    if (scene) {
      paintLive(scene);
    }
  };
  if (isLive && live) {
    paintLive(live);
  } else {
    // Either may fail to arrive on a bad line. The list beside the map works without it.
    paintStill().catch(() => undefined);
    if (isLive) {
      goLive().catch(() => undefined);
    }
  }

  return () => {
    isDone = true;
    letGo();
    still?.dispose();
  };
}

/** Gives the graphics card everything back. The next map starts afresh. */
export function closeStage() {
  timesLeft += 1;
  live?.drawing.dispose();
  live = null;
  stillParts = null;
}
