import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { TripReminder, useTripReminders } from "./TripReminder";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/account",
});
beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  for (const name of ["Element", "Event", "HTMLElement", "HTMLInputElement", "Node"]) {
    globalThis[name] = dom.window[name];
  }
  globalThis.getComputedStyle = dom.window.getComputedStyle;
});
afterEach(() => document.body.replaceChildren());
afterAll(() => dom.window.close());

const NOW = Date.parse("2026-12-31T08:00:00Z");
const TRIPS = [
  { confirmedOfferId: "offer_1", destination: "Baku" },
  { confirmedOfferId: "offer_2", destination: "Kyoto" },
];

function Page({ lastDay, start }) {
  const reminders = useTripReminders(start);
  return TRIPS.map((trip) => (
    <TripReminder
      key={trip.confirmedOfferId}
      referenceNow={NOW}
      reminders={reminders}
      trip={{ ...trip, travelEndDate: lastDay, travelStartDate: "2020-01-01" }}
    />
  ));
}

async function open(start, answers = [], lastDay = "2099-01-05") {
  const asked = [];
  globalThis.fetch = mock((_url, { body }) => {
    asked.push(JSON.parse(body));
    return Promise.resolve(Response.json(answers.shift() ?? null, { status: 200 }));
  });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<Page lastDay={lastDay} start={start} />));
  const toggle = (index = 0) => container.querySelectorAll('[role="switch"]')[index];
  const type = (name, value) =>
    act(() => {
      const input = container.querySelector(`[name="${name}"]`);
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set.call(
        input,
        value
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  const submit = () => act(async () => container.querySelector('form [type="submit"]').click());
  const text = () => container.textContent;
  const button = (label) =>
    [...container.querySelectorAll("button")].find((node) => node.textContent === label);
  return {
    again: (next) => act(async () => root.render(<Page lastDay={lastDay} start={next} />)),
    asked,
    button,
    close: () => act(async () => root.unmount()),
    submit,
    text,
    toggle,
    type,
  };
}

const press = (node) => act(async () => node.click());
const PROVED = { available: true, phone: "•••• 0001", tripsOn: ["offer_1"] };

describe("Day plan reminders in the Account", () => {
  test("Asks for a number and its code first, then switches the reminder on", async () => {
    const view = await open({ available: true, phone: null, tripsOn: [] }, [
      { reason: "number_unreadable", status: "refused" },
      { phone: "•••• 0001", status: "sent" },
      { status: "wrong", triesLeft: 4 },
      { phone: "•••• 0001", status: "verified", tripsOn: [] },
      { isOn: true },
    ]);
    await press(view.toggle());
    expect(view.asked).toEqual([]);
    await view.type("reminderPhone", "98765 43210");
    await view.submit();
    expect(view.text()).toContain("Start with the country code");
    await view.type("reminderPhone", "+91 99999 00001");
    await view.submit();
    expect(view.text()).toContain("We sent six digits to •••• 0001");
    expect(document.activeElement?.getAttribute("name")).toBe("reminderCode");
    await view.type("reminderCode", "111111");
    await view.submit();
    expect(view.text()).toContain("You can try 4 more times");
    await view.type("reminderCode", "123456");
    await view.submit();
    expect(view.toggle().getAttribute("aria-checked")).toBe("true");
    expect(view.toggle(1).getAttribute("aria-checked")).toBe("false");
    expect(view.text()).toContain("A message to •••• 0001");
    expect(view.text()).not.toContain("99999");
    expect(view.asked.at(-1)).toEqual({
      action: "choose",
      confirmedOfferId: "offer_1",
      wanted: true,
    });
    await view.close();
  });

  test("Can be switched off while new reminders are not offered, and then disappears", async () => {
    const view = await open({ ...PROVED, available: false }, [{ isOn: false }]);
    expect(view.text()).not.toContain("Use another number");
    await press(view.toggle());
    expect(view.asked).toEqual([{ action: "choose", confirmedOfferId: "offer_1", wanted: false }]);
    expect(view.toggle()).toBeUndefined();
    await view.close();
  });

  test("Another number switches the reminders shown off, even when it ends in the same digits", async () => {
    const view = await open({ ...PROVED, tripsOn: ["offer_1", "offer_2"] }, [
      { phone: "•••• 0001", status: "sent" },
      { phone: "•••• 0001", status: "verified", tripsOn: [] },
      { isOn: true },
    ]);
    await press(view.button("Use another number"));
    await view.type("reminderPhone", "+91 99998 00001");
    await view.submit();
    await view.type("reminderCode", "123456");
    await view.submit();
    expect(view.toggle(0).getAttribute("aria-checked")).toBe("true");
    expect(view.toggle(1).getAttribute("aria-checked")).toBe("false");
    await view.close();
  });

  test("Is not offered for a trip that is over", async () => {
    const view = await open({ ...PROVED, tripsOn: [] }, [], "2020-01-02");
    expect(view.text()).toBe("");
    await view.close();
  });

  test("Keeps showing the old choice when saving fails", async () => {
    const view = await open(PROVED);
    await press(view.toggle());
    expect(view.toggle().getAttribute("aria-checked")).toBe("true");
    expect(view.text()).toContain("That did not go through");
    await view.close();
  });

  // Found by review: the switch stayed on here after a stop under Profile, until a reload.
  test("A reminder the server switched off is off here without a reload", async () => {
    const start = { available: true, phone: "+91 •••••• 3210", tripsOn: ["offer_1", "offer_2"] };
    const page = await open(start);
    expect(page.toggle().getAttribute("aria-checked")).toBe("true");
    await page.again({ ...start, tripsOn: ["offer_2"] });
    expect(page.toggle().getAttribute("aria-checked")).toBe("false");
    expect(page.toggle(1).getAttribute("aria-checked")).toBe("true");
    await page.close();
  });

  test("Shows nothing while reminders are off for everyone", async () => {
    const view = await open({ available: false, phone: null, tripsOn: [] });
    expect(view.text()).toBe("");
    await view.close();
  });
});
