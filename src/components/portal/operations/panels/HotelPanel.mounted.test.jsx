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
    hotels.set(id, { ...args, earlyCheckIn: false, lateCheckout: false });
    return { id };
  },
  "crm/ops:updateHotel": ({ hotelId, seen = {}, ...args }) => {
    if (refusals > 0) {
      refusals -= 1;
      throw new Error("The connection was lost.");
    }
    for (const [name, value] of Object.entries(seen)) {
      expect(hotels.get(hotelId)[name]).toBe(value);
    }
    hotels.set(hotelId, { ...hotels.get(hotelId), ...args });
    return { id: hotelId };
  },
};
mock.module("convex/react", () => ({
  useMutation: (reference) => async (args) => {
    const name = getFunctionName(reference);
    calls.push([name, args]);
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
    [...document.querySelectorAll('[role="option"]')].find((one) => one.textContent === words);
  await until(option);
  await act(async () => option().click());
};
const save = async () => {
  const before = calls.length;
  await act(async () =>
    container
      .querySelector("form")
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
  );
  await until(
    () =>
      finished.length > 0 ||
      (calls.length > before && !container.querySelector('[type="submit"]').disabled)
  );
};

test("A new hotel whose early check in was refused is made once, and saved by the next Save", async () => {
  await type("name", "Hotel Meera");
  await choose("earlyCheckIn", "Yes");
  refusals = 1;
  await save();
  expect(container.querySelector('[role="alert"]').textContent).not.toBe("");
  expect(finished).toEqual([]);

  await type("name", "Hotel Meera Palace");
  await save();
  expect([...hotels.values()]).toMatchObject([
    { earlyCheckIn: true, lateCheckout: false, name: "Hotel Meera Palace" },
  ]);
  expect(calls.filter(([name]) => name === "crm/ops:createHotel")).toHaveLength(1);
  expect(finished).toEqual(["Hotel Meera Palace is saved."]);
});

test("Early check in that is taken back after a refusal is not kept, and nothing else is made", async () => {
  await type("name", "Hotel Meera");
  await choose("lateCheckout", "Yes");
  refusals = 2;
  await save();
  await save();
  await choose("lateCheckout", "No");
  await save();
  expect([...hotels.values()]).toMatchObject([{ lateCheckout: false, name: "Hotel Meera" }]);
  expect(finished).toEqual(["Hotel Meera is saved."]);
});

test("Save pressed twice at once after a refusal changes the one hotel, by what was changed", async () => {
  await type("name", "Hotel Meera");
  await choose("earlyCheckIn", "Yes");
  refusals = 1;
  await save();
  const send = () =>
    container
      .querySelector("form")
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  await act(() => {
    send();
    send();
  });
  await until(() => finished.length > 0);
  expect(calls.map(([name]) => name)).toEqual([
    "crm/ops:createHotel",
    "crm/ops:updateHotel",
    "crm/ops:updateHotel",
  ]);
  expect(calls[2][1]).toMatchObject({ earlyCheckIn: true, seen: { earlyCheckIn: false } });
  expect(calls[2][1]).not.toHaveProperty("name");
  expect([...hotels.values()]).toMatchObject([{ earlyCheckIn: true, name: "Hotel Meera" }]);
});

test("A plain new hotel takes one call", async () => {
  await type("name", "Hotel Meera");
  await save();
  expect(calls.map(([name]) => name)).toEqual(["crm/ops:createHotel"]);
});
