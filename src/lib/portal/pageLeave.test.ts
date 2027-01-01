import { afterEach, beforeEach, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { guardPageLeave, isPanelInFront, openLayer } from "./pageLeave";

const before = globalThis.window;
let dom: JSDOM;
let navigation: EventTarget & { traverseTo: (key: string) => void };
let visited: string[];
let dropped = 0;
const asked: (() => void)[] = [];
let stop: () => void;

beforeEach(() => {
  dom = new JSDOM("", { url: "https://citius.test/portal/queries?open=query&id=q-1" });
  visited = [];
  dropped = 0;
  asked.length = 0;
  navigation = Object.assign(new EventTarget(), {
    traverseTo: (key: string) => {
      visited.push(key);
    },
  });
  Object.assign(dom.window, { navigation });
  Object.assign(globalThis, { window: dom.window });
  stop = guardPageLeave({
    ask: (move) => asked.push(move),
    check: (to) => (to?.pathname === "/portal/queries" ? "go" : "ask"),
    discard: () => {
      dropped += 1;
    },
  });
});
afterEach(() => {
  stop();
  dom.window.close();
  Object.assign(globalThis, { window: before });
});

function traverse(path: string, { cancelable = true, navigationType = "traverse" } = {}) {
  const event = Object.assign(new Event("navigate", { cancelable }), {
    destination: { key: "earlier", url: `https://citius.test${path}` },
    navigationType,
  });
  navigation.dispatchEvent(event);
  return event.defaultPrevented;
}

test("Back is refused before the router sees it, and goes on after the person agrees", () => {
  expect(traverse("/portal/pipeline")).toBe(true);
  expect(asked).toHaveLength(1);
  expect(visited).toEqual([]);
  expect(dropped).toBe(0);
  asked[0]();
  expect(dropped).toBe(1);
  expect(visited).toEqual(["earlier"]);
  // The move they agreed to passes without a second question.
  expect(traverse("/portal/pipeline")).toBe(false);
  expect(asked).toHaveLength(1);
});

test("Back within the page, and moves the app makes itself, are left alone", () => {
  expect(traverse("/portal/queries")).toBe(false);
  expect(traverse("/portal/pipeline", { navigationType: "push" })).toBe(false);
  expect(asked).toHaveLength(0);
});

test("A panel that opens under quick search or a preview does not come in front of it", () => {
  const search = openLayer({ back: null });
  const panel = openLayer({ back: null, leave: () => undefined });
  expect([search.isFront(), panel.isFront(), isPanelInFront()]).toEqual([true, false, false]);
  search.remove();
  expect([panel.isFront(), isPanelInFront()]).toEqual([true, true]);
  const second = openLayer({ back: null, leave: () => undefined });
  expect([panel.isFront(), second.isFront()]).toEqual([false, true]);
  second.remove();
  panel.remove();
});
