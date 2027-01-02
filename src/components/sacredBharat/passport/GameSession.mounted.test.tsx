import { afterEach, beforeEach, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { until } from "@/components/portal/portalTestWaits";

const GLOBALS = ["document", "Event", "fetch", "HTMLElement", "Node", "window"];
const saved = new Map<string, unknown>();
let answer: () => Promise<Response>;
let dom: JSDOM;
let root: Root;

const isDown = () => Promise.resolve(Response.json({ message: "down" }, { status: 500 }));
const nobodyIsSignedIn = () => Promise.resolve(Response.json(null));

beforeEach(() => {
  dom = new JSDOM("<!doctype html><main></main>", { url: "https://citiusholidays.com/" });
  for (const name of GLOBALS) {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name)?.value);
  }
  Object.assign(globalThis, {
    document: dom.window.document,
    Event: dom.window.Event,
    fetch: () => answer(),
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    Node: dom.window.Node,
    window: dom.window,
  });
});
afterEach(async () => {
  await act(() => root.unmount());
  dom.window.close();
  Object.assign(globalThis, Object.fromEntries(saved));
});

test("A failed session check says so, and never shows the passport as an empty one", async () => {
  answer = isDown;
  const [{ createRoot }, { default: GameSession }, { usePassport }] = await Promise.all([
    import("react-dom/client"),
    import("./GameSession"),
    import("./passport"),
  ]);
  function State() {
    const { isGuest, isOpen } = usePassport();
    return <output>{`${isOpen ? "open" : "closed"}, ${isGuest ? "guest" : "unknown"}`}</output>;
  }
  const main = dom.window.document.querySelector("main");
  if (!main) {
    throw new Error("The fixture is incomplete");
  }
  root = createRoot(main);
  await act(() =>
    root.render(
      <GameSession>
        <State />
      </GameSession>
    )
  );
  await until(() =>
    main.textContent?.includes("We cannot check right now whether you are signed in.")
  );
  expect(main.querySelector("output")?.textContent).toBe("closed, unknown");
  // The footer makes room for the message for as long as it is there.
  const { body } = dom.window.document;
  expect(body.hasAttribute("data-passport-notice")).toBe(true);
  expect(body.style.getPropertyValue("--passport-notice-room")).toBe(`${dom.window.innerHeight}px`);

  // The next check works, and nobody is signed in after all.
  answer = nobodyIsSignedIn;
  const { authClient } = await import("@/lib/auth-client");
  await act(() => authClient.$store.notify("$sessionSignal"));
  await until(() => main.querySelector("output")?.textContent === "open, guest");
  expect(main.textContent).not.toContain("We cannot check right now whether you are signed in.");
  expect(body.hasAttribute("data-passport-notice")).toBe(false);
  expect(body.style.getPropertyValue("--passport-notice-room")).toBe("");
});
