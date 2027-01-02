import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { act, Fragment } from "react";
import { aMoment, dialogIsIn, until } from "../portalTestWaits";
import { installPortalDom } from "../workspace/officeCheckIn/officeCheckInTestHarness";

const PAGE = "https://citius.test/portal/operations/people";
const dom = installPortalDom(PAGE);
const KEY = "columns.people";
const nothing = () => undefined;
const parts = {};
let root;

mock.module("next/navigation", () => ({
  usePathname: () => "/portal/operations/people",
  useRouter: () => ({ push: nothing }),
  useSearchParams: () => new URLSearchParams(dom.window.location.search),
}));

beforeAll(async () => {
  // Nothing has a size here, so everything on the page counts as shown.
  dom.window.Element.prototype.getClientRects = () => [{}];
  globalThis.localStorage = dom.window.localStorage;
  const loaded = await Promise.all([
    import("react-dom/client"),
    import("./operationsContext"),
    import("./operationsAddress"),
    import("./ThingPanel"),
  ]);
  Object.assign(parts, ...loaded);
  root = parts.createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await show({ names: [] });
  dom.window.history.replaceState(null, "", PAGE);
});
afterAll(() => {
  mock.restore();
  dom.window.close();
});

/** `round` draws the page afresh, as agreeing to lose typed words does. */
const show = ({ names, open = false, round = 0, tools = false }) =>
  act(async () =>
    root.render(
      <parts.OperationsContext
        value={{
          back: nothing,
          close: nothing,
          reader: { canEdit: true },
          thing: open ? parts.parseThing(KEY) : null,
          trips: [],
        }}
      >
        <Fragment key={round}>
          <main>
            <a href="/portal/operations/todo">To do</a>
            <section aria-label="People on this trip">
              {tools ? <button type="button">Change</button> : null}
              <table>
                <tbody>
                  {names.map(([id, name]) => (
                    <tr key={id}>
                      <th scope="row">
                        <button id={id} type="button">
                          {name}
                        </button>
                      </th>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </main>
          <parts.ThingPanel />
        </Fragment>
      </parts.OperationsContext>
    )
  );
const control = (words) =>
  [...document.querySelectorAll("main button")].find(({ textContent }) => textContent === words);
async function openFrom(element, page) {
  element.focus();
  parts.pushThing(KEY);
  await show({ ...page, open: true });
  await until(dialogIsIn);
}
async function focusAfterClosing(page) {
  await show(page);
  await until(() => !document.querySelector('[role="dialog"]'));
  return document.activeElement;
}
const NAMES = [
  ["one", "Asha Rao"],
  ["two", "Meera Shah"],
  ["three", "Meera Shah"],
];

test("The focus returns to the name that opened the panel", async () => {
  const page = { names: NAMES };
  await show(page);
  await openFrom(document.querySelector("#two"), page);
  expect((await focusAfterClosing(page)).id).toBe("two");
});

test("After typed words were dropped the page is new, and the focus is on the same person", async () => {
  const page = { names: NAMES };
  await show(page);
  await openFrom(document.querySelector("#three"), page);
  await show({ ...page, open: true, round: 1 });
  await until(dialogIsIn);
  expect((await focusAfterClosing({ ...page, round: 1 })).id).toBe("three");
});

test("After changing several people their button is gone, and the focus is in the list", async () => {
  const page = { names: NAMES, tools: true };
  await show(page);
  await openFrom(control("Change"), page);
  expect((await focusAfterClosing({ names: NAMES })).id).toBe("one");
});

test("A list that comes after the panel has gone still gets the focus, and no search box does", async () => {
  const page = { names: NAMES };
  await show(page);
  await openFrom(document.querySelector("#three"), page);
  await show({ names: [], open: true, round: 1 });
  await until(dialogIsIn);
  expect((await focusAfterClosing({ names: [], round: 1 })).tagName).toBe("MAIN");
  await show({ names: NAMES, round: 1 });
  await until(() => document.activeElement.id);
  expect(document.activeElement.id).toBe("three");
});

test("Who went on elsewhere before the list came stays there", async () => {
  const page = { names: NAMES };
  await show(page);
  await openFrom(document.querySelector("#two"), page);
  await show({ names: [], open: true, round: 1 });
  await until(dialogIsIn);
  await focusAfterClosing({ names: [], round: 1 });
  const link = document.querySelector("main a");
  link.focus();
  await show({ names: NAMES, round: 1 });
  await aMoment();
  expect(document.activeElement).toBe(document.querySelector("main a"));
});
