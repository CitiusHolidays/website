import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { trackPortalInputMode } from "./inputMode";

const dom = new JSDOM("<!doctype html>");
const { document: page } = dom.window;
const button = page.createElement("button");
page.body.append(button);
const press = (type: string) => button.dispatchEvent(new dom.window.Event(type, { bubbles: true }));
const mode = () => page.documentElement.dataset.portalInput;
let saved: Document;

beforeAll(() => {
  saved = globalThis.document;
  globalThis.document = page;
});
afterAll(() => {
  globalThis.document = saved;
  dom.window.close();
});

describe("What the person used last", () => {
  test("Follows keys and presses, and is known before the control hears of either", () => {
    const stop = trackPortalInputMode();
    const heard: (string | undefined)[] = [];
    const listen = () => heard.push(mode());
    button.addEventListener("keydown", listen);
    button.addEventListener("pointerdown", listen);
    expect(mode()).toBeUndefined();
    press("keydown");
    press("pointerdown");
    press("pointermove");
    expect(heard).toEqual(["key", "pointer"]);
    expect(mode()).toBe("pointer");
    stop();
  });

  test("Is heard when the control keeps the event to itself", () => {
    const stop = trackPortalInputMode();
    button.addEventListener("keydown", (event) => event.stopPropagation(), { once: true });
    press("keydown");
    expect(mode()).toBe("key");
    stop();
  });

  test("Leaves nothing behind when the Staff Workspace closes", () => {
    trackPortalInputMode()();
    expect(mode()).toBeUndefined();
    press("keydown");
    expect(mode()).toBeUndefined();
  });
});
