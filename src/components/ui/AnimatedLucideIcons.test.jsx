import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act, useEffect } from "react";

const dom = new JSDOM("<!doctype html><html><body></body></html>");
let createRoot;
let useAnimatedIconTrigger;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Node = dom.window.Node;
  ({ createRoot } = await import("react-dom/client"));
  ({ useAnimatedIconTrigger } = await import("./AnimatedLucideIcons"));
});

afterAll(() => dom.window.close());

function TriggerProbe({ firstRef, onReady, secondRef }) {
  const trigger = useAnimatedIconTrigger(firstRef, secondRef);
  useEffect(() => onReady(trigger), [onReady, trigger]);
  return null;
}

describe("Animated Lucide trigger coverage", () => {
  test("drives every icon from the full interactive hit area", async () => {
    const calls = [];
    const refs = ["first", "second"].map((name) => ({
      current: {
        startAnimation: () => calls.push(`start:${name}`),
        stopAnimation: () => calls.push(`stop:${name}`),
      },
    }));
    let trigger;
    const receiveTrigger = (nextTrigger) => {
      trigger = nextTrigger;
    };
    const container = document.createElement("div");
    const root = createRoot(container);

    await act(async () =>
      root.render(<TriggerProbe firstRef={refs[0]} onReady={receiveTrigger} secondRef={refs[1]} />)
    );

    trigger.onPointerEnter();
    trigger.onPointerLeave();

    expect(calls).toEqual(["start:first", "start:second", "stop:first", "stop:second"]);
    await act(async () => root.unmount());
  });

  test("a tap never starts the hover animation, so the icon cannot stick mid-animation", async () => {
    const calls = [];
    const ref = {
      current: {
        startAnimation: () => calls.push("start"),
        stopAnimation: () => calls.push("stop"),
      },
    };
    let trigger;
    const receiveTrigger = (nextTrigger) => {
      trigger = nextTrigger;
    };
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(<TriggerProbe firstRef={ref} onReady={receiveTrigger} />));

    trigger.onPointerEnter({ pointerType: "touch" });
    trigger.onPointerEnter({ pointerType: "pen" });
    expect(calls).toEqual([]);

    trigger.onPointerEnter({ pointerType: "mouse" });
    expect(calls).toEqual(["start"]);
    await act(async () => root.unmount());
  });
});
