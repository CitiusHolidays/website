import { afterEach, beforeEach, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import {
  expectDownload,
  guardPageLeave,
  isPanelInFront,
  leavePageFor,
  openLayer,
} from "./pageLeave";

const before = { Element: globalThis.Element, window: globalThis.window };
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
  Object.assign(globalThis, { Element: dom.window.Element, window: dom.window });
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
  Object.assign(globalThis, before);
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

/** The browser tells the page that it has stepped to `path`. Whether the router hears of it. */
function arrive(path: string) {
  dom.window.history.replaceState(null, "", path);
  let heard = false;
  const router = () => {
    heard = true;
  };
  dom.window.addEventListener("popstate", router);
  dom.window.dispatchEvent(new dom.window.PopStateEvent("popstate"));
  dom.window.removeEventListener("popstate", router);
  return heard;
}
const reload = () =>
  !dom.window.dispatchEvent(new dom.window.Event("beforeunload", { cancelable: true }));
const typeSomething = () =>
  dom.window.document.body.dispatchEvent(new dom.window.Event("input", { bubbles: true }));

test("Leave by a link is for that page: Back to another page right after it asks", () => {
  leavePageFor("/portal/people", () => dom.window.history.pushState(null, "", "/portal/people"));
  asked[0]();
  expect(traverse("/portal/pipeline")).toBe(true);
  expect(asked).toHaveLength(2);
});

test("Leave by a link is over once the person works on: a reload right after it asks", () => {
  leavePageFor("/portal/people", () => dom.window.history.pushState(null, "", "/portal/people"));
  asked[0]();
  typeSomething();
  expect(reload()).toBe(true);
});

test("A choice ends it as typing does, and another click does not", () => {
  const { body } = dom.window.document;
  body.innerHTML = '<i>Plain</i><div role="option"><i>Choice</i></div>';
  leavePageFor("/portal/people", () => undefined);
  asked[0]();
  body.querySelector("i")?.click();
  expect(reload()).toBe(false);
  body.querySelector<HTMLElement>('[role="option"] i')?.click();
  expect(reload()).toBe(true);
});

test("A choice by the keyboard ends it too, and Tab past a list does not", () => {
  const { body } = dom.window.document;
  body.innerHTML = '<div role="option"><i>Choice</i></div>';
  const press = (key: string) =>
    body
      .querySelector("i")
      ?.dispatchEvent(new dom.window.KeyboardEvent("keydown", { bubbles: true, key }));
  leavePageFor("/portal/people", () => undefined);
  asked[0]();
  press("Tab");
  expect(reload()).toBe(false);
  press("Enter");
  expect(reload()).toBe(true);
});

test("Leave by a link that loads the whole page is not asked again, however late it loads", () => {
  const { now } = Date;
  leavePageFor("/auth/out", () => undefined);
  asked[0]();
  Date.now = () => now() + 60_000;
  expect(reload()).toBe(false);
  Date.now = now;
});

test("A step that was agreed to passes however late it comes, and only once", () => {
  const { now } = Date;
  expect(traverse("/portal/pipeline")).toBe(true);
  asked[0]();
  Date.now = () => now() + 60_000;
  expect(traverse("/portal/pipeline")).toBe(false);
  expect(arrive("/portal/pipeline")).toBe(true);
  expect(traverse("/portal/pipeline")).toBe(true);
  Date.now = now;
  expect(asked).toHaveLength(2);
});

test("The router writing the same address again does not end what was agreed to", () => {
  expect(traverse("/portal/pipeline")).toBe(true);
  asked[0]();
  expect(traverse("/portal/pipeline")).toBe(false);
  dom.window.history.replaceState(null, "", "/portal/pipeline");
  for (const navigationType of ["traverse", "replace"]) {
    navigation.dispatchEvent(
      Object.assign(new Event("currententrychange"), { from: { index: 2 }, navigationType })
    );
  }
  expect(arrive("/portal/pipeline")).toBe(true);
  expect(asked).toHaveLength(1);
});

test("A download still starts without a question", () => {
  expectDownload();
  expect(reload()).toBe(false);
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
