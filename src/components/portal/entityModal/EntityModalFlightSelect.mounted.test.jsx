import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { act, useState } from "react";
import { installPortalDom } from "../workspace/officeCheckIn/officeCheckInTestHarness";

const dom = installPortalDom("https://citius.test/portal/flights");

let createRoot;
let FlightField;

beforeAll(async () => {
  [{ createRoot }, { FlightField }] = await Promise.all([
    import("react-dom/client"),
    import("./EntityModalFlightSelect"),
  ]);
});
afterAll(() => dom.window.close());

const leg = (origin, destination, departTime, flightNumber) => ({
  dateLabel: "2026-10-01",
  day: "2026-10-01",
  departTime,
  destination,
  flightNumber,
  origin,
});
const FLIGHTS = [
  {
    airline: "Synthetic Air",
    canChoose: true,
    id: "f1",
    legs: [leg("BOM", "DPS", "02:40", "SY 101")],
    name: "Group one",
    route: "BOM - DPS",
  },
  {
    airline: "Synthetic Air",
    canChoose: true,
    id: "f2",
    legs: [leg("BOM", "DPS", "09:15", "SY 105")],
    name: "Group two",
    route: "BOM - DPS",
  },
];
const booking = (fields) => ({ flights: FLIGHTS, pnrFlightId: null, travellerCount: 0, ...fields });
const NEW = { airline: "", flightGroupId: "", jobCardId: "job_1", route: "" };

async function mountField(loaded, initial) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const latest = { form: initial };
  function Form() {
    const [form, setForm] = useState(initial);
    latest.form = form;
    return (
      <FlightField
        booking={loaded}
        form={form}
        patchForm={(patch) => setForm((current) => ({ ...current, ...patch }))}
      />
    );
  }
  await act(async () => root.render(<Form />));
  const trigger = () => container.querySelector('[data-field-key="flightGroupId"]');
  const options = () => [...document.querySelectorAll('[role="option"]')];
  return {
    choose: async (text) => {
      await act(async () =>
        trigger().dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }))
      );
      const shown = options().map((option) => option.textContent.trim());
      await act(async () =>
        options()
          .find((option) => option.textContent.includes(text))
          .click()
      );
      return shown;
    },
    container,
    latest,
    trigger,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

describe("The Flight field of a PNR", () => {
  test("Tells two flights on one day apart, and says who will see the chosen one", async () => {
    const field = await mountField(booking({ travellerCount: 2 }), NEW);
    expect(field.container.textContent).not.toContain("will see this flight");
    const shown = await field.choose("SY 105");
    expect(shown).toEqual([
      "No flight",
      "Thu 01/10/2026, 02:40 · SY 101 BOM-DPS · Synthetic Air · Group one",
      "Thu 01/10/2026, 09:15 · SY 105 BOM-DPS · Synthetic Air · Group two",
    ]);
    expect(field.latest.form).toMatchObject({
      airline: "Synthetic Air",
      flightGroupId: "f2",
      route: "BOM-DPS",
    });
    expect(field.trigger().textContent).toContain("09:15");
    const line = document.getElementById(field.trigger().getAttribute("aria-describedby"));
    expect(line.textContent).toBe(
      "The 2 travellers on this booking will see this flight in their app."
    );
    await field.choose("No flight");
    expect(field.latest.form).toMatchObject({ airline: "", flightGroupId: "", route: "" });
    await field.unmount();
  });

  test("Without flights says where they come from, and stays usable", async () => {
    const field = await mountField(booking({ flights: [] }), NEW);
    expect(field.container.textContent).toContain("No flights on this Job Card yet.");
    expect(field.trigger().disabled).toBe(false);
    await field.unmount();
  });

  test("Names another group's saved flight and leaves it alone", async () => {
    const [mine, theirs] = FLIGHTS;
    const flights = [mine, { ...theirs, canChoose: false }];
    const field = await mountField(booking({ flights, travellerCount: null }), {
      ...NEW,
      entityId: "pnr_1",
      flightGroupId: "f2",
    });
    expect(field.trigger().textContent).toContain("SY 105");
    expect(field.trigger().disabled).toBe(true);
    await field.unmount();
  });
});
