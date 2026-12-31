import { afterAll, beforeAll, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act, memo } from "react";
import { createRoot } from "react-dom/client";
import { rememberView, useLastView } from "./operationsAddress";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citius.test/portal/operations/trip/1",
});
const ALL = ["todo", "trips", "calendar"];
let root;
let container;

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterAll(async () => {
  await act(async () => root.unmount());
  dom.window.close();
});

test("The switch and the way back name the same view, also on a page that was kept", async () => {
  // A page the app keeps gets no new props when it is shown again.
  const Kept = memo(({ allowed }) => <p>{useLastView(allowed)}</p>);
  const shown = () => [...container.querySelectorAll("p")].map((one) => one.textContent);
  await act(async () =>
    root.render(
      <>
        <Kept allowed={ALL} />
        <Kept allowed={ALL} />
        <Kept allowed={ALL.slice(1)} />
      </>
    )
  );
  expect(shown()).toEqual(["todo", "todo", "trips"]);
  await act(async () => rememberView("calendar"));
  expect(shown()).toEqual(["calendar", "calendar", "calendar"]);
  expect(window.localStorage.getItem("citius:operations:view")).toBe("calendar");
  // Somebody without "To do" gets the first view they have.
  await act(async () => rememberView("todo"));
  expect(shown()).toEqual(["todo", "todo", "trips"]);
});
