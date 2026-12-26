import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { formatDisplayDateInputDigits, isoDayFromDisplayDate } from "@/lib/formatDate";
import { PortalDateInput } from "./PortalDateInput";

const noop = () => undefined;
let createRoot;

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/portal",
});

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Node = dom.window.Node;
  globalThis.Event = dom.window.Event;
  globalThis.InputEvent = dom.window.InputEvent;
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  ({ createRoot } = await import("react-dom/client"));
});

afterAll(() => dom.window.close());

describe("Mounted PortalDateInput", () => {
  test("Displays DD/MM/YYYY from an ISO value", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () =>
      root.render(
        <PortalDateInput aria-label="Travel start date" onChange={noop} value="2026-06-04" />
      )
    );

    const textInput = container.querySelector('input[type="text"]');
    expect(textInput.value).toBe("04/06/2026");
    expect(textInput.className).toContain("text-sm");

    await act(async () => root.unmount());
    container.remove();
  });

  test("Formats eight typed digits and resolves them to ISO storage", () => {
    const display = formatDisplayDateInputDigits("04062026");
    expect(display).toBe("04/06/2026");
    expect(isoDayFromDisplayDate(display)).toBe("2026-06-04");
  });

  test("Keeps the hidden native date picker wired to ISO value and onChange", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    let pickerOpened = false;
    await act(async () =>
      root.render(
        <PortalDateInput aria-label="Travel end date" onChange={noop} value="2026-06-04" />
      )
    );

    const nativeInput = container.querySelector('input[type="date"]');
    expect(nativeInput.value).toBe("2026-06-04");
    expect(nativeInput.getAttribute("aria-label")).toBe("Travel end date calendar picker");
    nativeInput.showPicker = () => {
      pickerOpened = true;
    };

    await act(async () => nativeInput.click());
    expect(pickerOpened).toBe(true);

    await act(async () => root.unmount());
    container.remove();
  });

  test("Explains a typed date that does not exist and keeps what was typed", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const changes = [];
    await act(async () =>
      root.render(
        <PortalDateInput
          aria-label="Travel end date"
          invalidMessage="Enter a real date as DD/MM/YYYY."
          onChange={(value) => changes.push(value)}
          value=""
        />
      )
    );
    const input = container.querySelector('input[type="text"]');
    act(() => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set.call(
        input,
        "31/02/2027"
      );
      input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
    act(() => {
      input.dispatchEvent(new dom.window.FocusEvent("focusout", { bubbles: true }));
    });

    expect(input.value).toBe("31/02/2027");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(input.getAttribute("aria-describedby"))?.textContent).toBe(
      "Enter a real date as DD/MM/YYYY."
    );
    expect(changes).toEqual([]);

    await act(async () => root.unmount());
    container.remove();
  });

  describe("A date stored in an older format", () => {
    const STORED = "15/01/2027";
    /** A form around the field: it holds what the field last reported. */
    async function renderStored(run) {
      const container = document.createElement("div");
      document.body.append(container);
      const root = createRoot(container);
      const changes = [];
      const show = (value) =>
        root.render(
          <PortalDateInput
            aria-label="Due date"
            onChange={(next) => {
              changes.push(next);
              show(next);
            }}
            value={value}
          />
        );
      await act(async () => show(STORED));
      const input = container.querySelector('input[type="text"]');
      const picker = container.querySelector('input[type="date"]');
      const leave = () =>
        act(async () =>
          input.dispatchEvent(new dom.window.FocusEvent("focusout", { bubbles: true }))
        );
      const type = (text) =>
        act(() => {
          Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set.call(
            input,
            text
          );
          input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
        });
      await run({ changes, input, leave, picker, type });
      await act(async () => root.unmount());
      container.remove();
    }

    test("Is shown as stored and stays when someone tabs or clicks through it", () =>
      renderStored(async ({ changes, input, leave }) => {
        expect(input.value).toBe(STORED);
        await act(async () => input.focus());
        await leave();
        await act(async () => input.click());
        await act(async () =>
          input.dispatchEvent(
            new dom.window.KeyboardEvent("keydown", { bubbles: true, key: "Enter" })
          )
        );
        await leave();
        expect(changes).toEqual([]);
        expect(input.value).toBe(STORED);
      }));

    test("Stays when the calendar is opened and closed", () =>
      renderStored(async ({ changes, input, leave, picker }) => {
        picker.showPicker = noop;
        await act(async () => picker.click());
        await leave();
        expect(changes).toEqual([]);
        expect(input.value).toBe(STORED);
      }));

    test("Is replaced by a typed date and removed by clearing the field", async () => {
      await renderStored(async ({ changes, input, type }) => {
        await type("16/01/2027");
        expect(changes).toEqual(["2027-01-16"]);
        expect(input.value).toBe("16/01/2027");
      });
      await renderStored(async ({ changes, input, leave, type }) => {
        await type("");
        await leave();
        expect(changes).toEqual([""]);
        expect(input.value).toBe("");
      });
    });
  });
});
