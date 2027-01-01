import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { act } from "react";
import { installPortalDom } from "../workspace/officeCheckIn/officeCheckInTestHarness";

const PAGE_HEIGHT = 844;
const KEYBOARD = 336;
const dom = installPortalDom("https://citius.test/portal/operations/people");
const viewport = Object.assign(new dom.window.EventTarget(), {
  height: PAGE_HEIGHT,
  offsetTop: 0,
  scale: 1,
});
const parts = {};
const brought = [];
let root;

beforeAll(async () => {
  dom.window.innerHeight = PAGE_HEIGHT;
  dom.window.visualViewport = viewport;
  dom.window.Element.prototype.scrollIntoView = function scrollIntoView() {
    brought.push(this.id);
  };
  const loaded = await Promise.all([import("react-dom/client"), import("./RecordDrawer")]);
  Object.assign(parts, ...loaded);
  root = parts.createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(() => show(false));
afterAll(() => dom.window.close());

const popupRef = { current: null };
const nothing = () => null;
const show = (open) =>
  act(async () =>
    root.render(
      <parts.RecordDrawer
        finalFocus={nothing}
        onRequestClose={nothing}
        open={open}
        popupRef={popupRef}
        titleId="title"
      >
        <h2 id="title">Asha Rao</h2>
        <input aria-label="Food" id="food" />
      </parts.RecordDrawer>
    )
  );
const keyboard = (isUp) =>
  act(() => {
    viewport.height = PAGE_HEIGHT - (isUp ? KEYBOARD : 0);
    viewport.dispatchEvent(new dom.window.Event("resize"));
    return Promise.resolve();
  });
const inset = () => document.documentElement.style.getPropertyValue("--portal-panel-keyboard");

test("A record's panel ends above the phone's keyboard and keeps the field in use in view", async () => {
  await show(true);
  document.querySelector("#food").focus();
  await keyboard(true);
  expect(inset()).toBe(`${KEYBOARD}px`);
  expect(brought).toEqual(["food"]);
  await keyboard(false);
  expect(inset()).toBe("0px");
  expect(brought).toEqual(["food"]);
  await keyboard(true);
  await show(false);
  expect(inset()).toBe("");
});
