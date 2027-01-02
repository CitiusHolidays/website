import { afterEach, beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { JSDOM } from "jsdom";
import { act } from "react";
import { until } from "../../portalTestWaits";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citius.test/portal/operations/trip/1",
});
const nothing = () => undefined;
/** What the server was asked, in order, and the hotels it has. */
const calls = [];
const hotels = new Map();
/** How many changes the server refuses before it takes one. */
let refusals = 0;
let finished = [];
let container;
let parts;
let root;

const SERVER = {
  "crm/ops:createHotel": (args) => {
    const id = `hotels_${hotels.size + 1}`;
    hotels.set(id, args);
    return { id };
  },
};
mock.module("convex/react", () => ({
  useMutation: (reference) => async (args) => {
    const name = getFunctionName(reference);
    calls.push([name, args]);
    if (refusals > 0) {
      refusals -= 1;
      throw new Error("The connection was lost.");
    }
    return await SERVER[name](args);
  },
  useQuery: nothing,
}));
mock.module("../useTrip", () => ({ useTripGroups: () => [] }));

beforeAll(async () => {
  for (const name of Object.getOwnPropertyNames(dom.window)) {
    if (!(name in globalThis) || ["Event", "MouseEvent", "localStorage"].includes(name)) {
      Object.defineProperty(globalThis, name, {
        configurable: true,
        value: dom.window[name],
        writable: true,
      });
    }
  }
  dom.window.matchMedia = () => ({
    addEventListener: nothing,
    matches: false,
    removeEventListener: nothing,
  });
  dom.window.HTMLElement.prototype.scrollIntoView = nothing;
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const loaded = await Promise.all([
    import("react-dom/client"),
    import("../../PortalConfirmDialog"),
    import("../../PortalToast"),
    import("../operationsContext"),
    import("./HotelPanel"),
  ]);
  parts = Object.assign({}, ...loaded);
});
beforeEach(async () => {
  calls.length = 0;
  hotels.clear();
  finished = [];
  refusals = 0;
  container = document.body.appendChild(document.createElement("div"));
  root = parts.createRoot(container);
  const finish = (end) => finished.push(end.message);
  await act(async () =>
    root.render(
      <parts.PortalToastProvider>
        <parts.PortalConfirmProvider>
          <parts.OperationsContext value={{ finish, today: "2027-01-04", trips: [] }}>
            <parts.HotelPanel
              id="new"
              trip={{ destination: "Kashmir", jobCardId: "jobCards_1", steps: [] }}
            />
          </parts.OperationsContext>
        </parts.PortalConfirmProvider>
      </parts.PortalToastProvider>
    )
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const field = (key) => container.querySelector(`input[data-field-key="${key}"]`);
const type = (key, text) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field(key), text);
    field(key).dispatchEvent(new Event("input", { bubbles: true }));
  });
const choose = async (key, words) => {
  const control = container.querySelector(`[data-field-key="${key}"]`);
  const button = control.matches("button") ? control : control.querySelector("button");
  await act(async () => button.click());
  const option = () =>
    [
      ...(document
        .getElementById(button.getAttribute("aria-controls"))
        ?.querySelectorAll('[role="option"]') ?? []),
    ].find((one) => one.textContent === words);
  await until(option);
  await act(async () => option().click());
};
const save = async () => {
  const before = calls.length;
  await act(async () => submit());
  await until(
    () =>
      finished.length > 0 ||
      (calls.length > before && !container.querySelector('[type="submit"]').disabled)
  );
};

const submit = () =>
  container
    .querySelector("form")
    .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));

test("A new hotel goes out whole in one call, so no refusal leaves half of one behind", async () => {
  await type("name", "Hotel Meera");
  await choose("earlyCheckIn", "Yes");
  refusals = 2;
  await save();
  await save();
  expect(hotels.size).toBe(0);
  expect(container.querySelector('[role="alert"]').textContent).not.toBe("");
  expect(finished).toEqual([]);

  await type("name", "Hotel Meera Palace");
  await choose("lateCheckout", "Yes");
  await act(() => {
    submit();
    submit();
  });
  await until(() => finished.length > 0);
  expect([...hotels.values()]).toMatchObject([
    { earlyCheckIn: true, lateCheckout: true, name: "Hotel Meera Palace" },
  ]);
  expect(calls.map(([name]) => name)).toEqual([
    "crm/ops:createHotel",
    "crm/ops:createHotel",
    "crm/ops:createHotel",
  ]);
  expect(finished).toEqual(["Hotel Meera Palace is saved."]);
});

test("A plain new hotel has no early check in and no late check out", async () => {
  await type("name", "Hotel Meera");
  await save();
  expect([...hotels.values()]).toMatchObject([{ earlyCheckIn: false, lateCheckout: false }]);
  expect(calls).toHaveLength(1);
});
