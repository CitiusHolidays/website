import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";

const noop = () => undefined;
let Input;
let MultiSelect;
let QueryFilePicker;
let Select;
let Textarea;
let createRoot;
const parts = {};

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/portal/queries",
});

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Element = dom.window.Element;
  globalThis.Node = dom.window.Node;
  globalThis.CustomEvent = dom.window.CustomEvent;
  globalThis.MutationObserver = dom.window.MutationObserver;
  globalThis.KeyboardEvent = dom.window.KeyboardEvent;
  globalThis.getComputedStyle = dom.window.getComputedStyle;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = (frame) => clearTimeout(frame);
  dom.window.requestAnimationFrame = globalThis.requestAnimationFrame;
  dom.window.cancelAnimationFrame = globalThis.cancelAnimationFrame;
  // React checks what the page can do as it loads, so it comes after the DOM.
  ({ createRoot } = await import("react-dom/client"));
  ({ Input, MultiSelect, QueryFilePicker, Select, Textarea } = await import("./PortalModalForm"));
  Object.assign(
    parts,
    ...(await Promise.all([
      import("./PortalConfirmDialog"),
      import("./PortalModalForm"),
      import("./PortalToast"),
    ]))
  );
});

afterAll(() => dom.window.close());

describe("Mounted portal modal form contracts", () => {
  test("Keeps exact required copy and attributes on Staff text fields", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);

    await act(async () =>
      root.render(
        <Input
          id="traveller-name"
          label="Traveller name"
          onChange={noop}
          placeholder="Enter traveller name"
          required
          value=""
        />
      )
    );

    const input = container.querySelector('input[placeholder="Enter traveller name"]');
    const label = container.querySelector("label");
    expect(input?.getAttribute("placeholder")).toBe("Enter traveller name");
    expect(input?.hasAttribute("required")).toBe(true);
    expect(label?.getAttribute("for")).toBe(input?.id);
    expect(container.textContent).toContain("Traveller name * required");

    await act(async () => root.unmount());
  });

  test("Associates adjacent validation messages with text, date, and select controls", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    await act(async () =>
      root.render(
        <>
          <Input
            error="Enter a Client / Company."
            fieldKey="clientName"
            label="Client / Company"
            onChange={noop}
            value=""
          />
          <Input
            error="Travel Date From must be on or before Travel Date To."
            fieldKey="travelEndDate"
            label="Travel Date To"
            onChange={noop}
            type="date"
            value="2026-08-01"
          />
          <Select
            error="Select Category."
            fieldKey="category"
            label="Category"
            onChange={noop}
            options={[{ label: "Select category…", value: "" }]}
            value=""
          />
        </>
      )
    );

    const invalidControls = [...container.querySelectorAll('[aria-invalid="true"]')];
    expect(invalidControls).toHaveLength(3);
    for (const control of invalidControls) {
      const descriptionId = control.getAttribute("aria-describedby");
      expect(descriptionId).not.toBeNull();
      expect(container.querySelector(`#${descriptionId}`)?.textContent).not.toBe("");
    }

    await act(async () => root.unmount());
    container.remove();
  });

  test("Gives text, date, select, and long text one field style and keeps errors out of the name", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const shared = { error: "Check this.", onChange: noop, value: "" };
    await act(async () =>
      root.render(
        <>
          <Input {...shared} label="Client" />
          <Input {...shared} label="Travel date" type="date" />
          <Select {...shared} label="Source" options={[{ label: "Any", value: "" }]} />
          <Textarea {...shared} help="Say what changed." label="Notes" maxWords={3} />
        </>
      )
    );

    const controls = [...container.querySelectorAll(".portal-field")];
    expect(controls).toHaveLength(4);
    for (const control of controls) {
      const label = container.querySelector(`label[for="${control.id}"]`);
      expect(label?.textContent).not.toContain("Check this.");
    }
    const dateLabel = [...container.querySelectorAll("label")].find((label) =>
      label.textContent.includes("Travel date")
    );
    expect(dateLabel.querySelector("input")).toBeNull();
    const describedBy = container.querySelector("textarea").getAttribute("aria-describedby");
    const description = describedBy
      .split(" ")
      .map((id) => document.getElementById(id)?.textContent)
      .join(" ");
    expect(description).toBe("Say what changed. Check this. 0/3 words");

    await act(async () => root.unmount());
    container.remove();
  });

  test("Gives fixed text the lines it needs, and keeps what can be typed on one", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    const name = "JC/KS/073/26-27 - Dakshin Cement Works East Zone Dealers";
    await act(async () =>
      root.render(
        <>
          <Input label="Job Card" readOnly value={name} />
          <Input label="Hotel Name" onChange={noop} value={name} />
          <Input label="Airfare per Person" readOnly type="number" value="100" />
        </>
      )
    );
    const [jobCard, hotel, airfare] = container.querySelectorAll(".portal-field");
    expect([jobCard.tagName, jobCard.rows, jobCard.readOnly]).toEqual(["TEXTAREA", 1, true]);
    expect(jobCard.value).toBe(name);
    expect(container.querySelector(`label[for="${jobCard.id}"]`)?.textContent).toContain(
      "Job Card"
    );
    expect([hotel.tagName, airfare.tagName]).toEqual(["INPUT", "INPUT"]);
    await act(async () => root.unmount());
  });

  test("A long list opens short, with what is selected, and grows in the form instead of scrolling", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    const options = Array.from({ length: 30 }, (_, index) => `Q-${index} Client ${index}`);
    let value = [options[20]];
    const show = (list = options) =>
      act(async () =>
        root.render(
          <MultiSelect
            label="Queries"
            onChange={(next) => {
              value = next;
            }}
            options={list}
            value={value}
          />
        )
      );
    const boxes = () => [...container.querySelectorAll('[role="checkbox"]')];
    const names = () => boxes().map((box) => box.getAttribute("aria-label"));
    const toggle = async (name) => {
      await act(async () => boxes()[names().indexOf(name)].click());
      await show();
    };
    const button = () => container.querySelector("button[aria-expanded]");
    const find = async (text) => {
      const field = container.querySelector('input[type="search"]');
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set.call(
        field,
        text
      );
      await act(async () => field.dispatchEvent(new dom.window.Event("input", { bubbles: true })));
    };

    await show();
    expect(container.textContent).toContain(`Selected: ${options[20]}`);
    expect(names()).toEqual([...options.slice(0, 8), options[20]]);
    expect(container.innerHTML).not.toContain("overflow-y");

    // Clearing the tick keeps the row, and the focus on it, in place.
    await toggle(options[20]);
    expect(value).toEqual([]);
    expect(names()).toContain(options[20]);

    expect(button().textContent).toBe("Show all 30");
    await act(async () => button().click());
    expect(names()).toEqual(options);
    await act(async () => button().click());
    expect(boxes()).toHaveLength(9);

    await find("client 27");
    expect(names()).toEqual([options[27]]);
    expect(container.querySelector('[role="status"]').textContent).toBe("1 match");
    await toggle(options[27]);
    expect(value).toEqual([options[27]]);
    await find("");
    expect(names()).toEqual([...options.slice(0, 8), options[20], options[27]]);
    await find("zebra");
    expect(container.textContent).toContain("Nothing here matches “zebra”.");
    expect(container.textContent).toContain(`Selected: ${options[27]}`);

    const enter = new dom.window.KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "Enter",
    });
    await act(async () => container.querySelector('input[type="search"]').dispatchEvent(enter));
    expect(enter.defaultPrevented).toBe(true);

    await show(options.slice(0, 24));
    expect(boxes()).toHaveLength(24);
    expect(container.querySelector('input[type="search"]')).toBeNull();
    await act(async () => root.unmount());
  });

  test("Says when a chosen record is not in the list instead of showing its database id", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    const options = [{ label: "Select job card…", value: "" }];
    await act(async () =>
      root.render(
        <>
          <Select
            label="Job Card"
            onChange={noop}
            options={options}
            value="tn7ezqz7z2xrhw1ddn9sxn5wvd8mh4q4"
          />
          <Select label="Category" onChange={noop} options={options} value="Old category" />
        </>
      )
    );

    const [jobCard, category] = container.querySelectorAll('[role="combobox"]');
    expect(jobCard.textContent).toBe("Current record (not in this list)");
    expect(category.textContent).toBe("Old category");
    await act(async () => root.unmount());
  });

  test("Keeps DD/MM/YYYY editing plus the native calendar input", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);

    await act(async () =>
      root.render(
        <Input
          id="travel-date"
          label="Travel date"
          onChange={noop}
          required
          type="date"
          value="2026-08-06"
        />
      )
    );

    const visibleInput = container.querySelector('#travel-date[type="text"]');
    const nativePicker = container.querySelector('input[type="date"]');
    const label = container.querySelector('label[for="travel-date"]');
    expect(label).not.toBeNull();
    expect(visibleInput?.value).toBe("06/08/2026");
    expect(visibleInput?.getAttribute("placeholder")).toBe("DD/MM/YYYY");
    expect(nativePicker?.value).toBe("2026-08-06");

    await act(async () => root.unmount());
  });

  test("Keeps textarea word limits and native multi-file attachment attributes", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);

    await act(async () =>
      root.render(
        <>
          <Textarea label="Notes" maxWords={3} onChange={noop} value="" />
          <QueryFilePicker files={[]} inputId="query-files" onChange={noop} />
        </>
      )
    );

    expect(container.querySelector("textarea")?.getAttribute("rows")).toBe("4");
    expect(container.textContent).toContain("0/3 words");

    const fileInput = container.querySelector('#query-files[type="file"]');
    expect(fileInput?.hasAttribute("multiple")).toBe(true);
    expect(fileInput?.getAttribute("accept")).toContain(".pdf");
    expect(fileInput?.getAttribute("accept")).toContain(".xlsx");

    await act(async () => root.unmount());
  });

  test("Keeps Select and MultiSelect public string and array callbacks controlled", async () => {
    const selectChanges = [];
    const multiChanges = [];
    const formMultiChanges = [];
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const handleSelectChange = (value) => selectChanges.push(value);
    const handleMultiChange = (value) => multiChanges.push(value);

    await act(async () =>
      root.render(
        <>
          <Select
            label="Role"
            onChange={handleSelectChange}
            options={[
              { label: "All roles (2)", value: "" },
              { label: "Sales (1)", value: "sales" },
            ]}
            required
            value=""
          />
          <MultiSelect
            label="Teams"
            onChange={handleMultiChange}
            options={["Sales", "Contracting"]}
            value={["Sales"]}
          />
          <MultiSelect
            formField="staffRoles"
            label="Staff roles"
            onChange={(field, value) => formMultiChanges.push([field, value])}
            options={["Admin", "HR"]}
            value={["Admin"]}
          />
        </>
      )
    );

    const select = container.querySelector('[role="combobox"]');
    expect(select?.textContent).toContain("All roles (2)");
    expect(select?.closest("label")).toBeNull();
    expect(select?.getAttribute("aria-required")).toBe("true");
    expect(
      container.querySelector('input[aria-hidden="true"]:not([type="checkbox"])')?.required
    ).toBe(true);
    await act(async () => {
      select.focus();
      await new Promise((resolve) => setTimeout(resolve, 0));
      select.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "s" }));
    });
    expect(selectChanges).toEqual(["sales"]);

    const contracting = container.querySelector('[role="checkbox"][aria-label="Contracting"]');
    await act(async () => contracting.click());
    expect(multiChanges).toEqual([["Sales", "Contracting"]]);

    const staffHr = container.querySelector('[role="checkbox"][aria-label="HR"]');
    await act(async () => staffHr.click());
    expect(formMultiChanges).toEqual([["staffRoles", ["Admin", "HR"]]]);

    await act(async () => root.unmount());
    container.remove();
  });
});

describe("Files already saved with a form", () => {
  const FILE = {
    createdAt: "2026-12-01T00:00:00.000Z",
    fileName: "itinerary.pdf",
    fileSize: 193,
    id: "file-1",
    uploadedAt: "2026-12-01T00:00:00.000Z",
  };
  const panels = {
    "a proposal document": () => (
      <parts.FinalizedProposalPdfPanel
        attachFinalizedPdf={noop}
        finalizedPdf={FILE}
        generateFinalizedPdfUploadUrl={noop}
        getFinalizedPdfUrl={noop}
        proposalId="proposal-1"
        removeFinalizedPdf={noop}
      />
    ),
    "an attached file": () => (
      <parts.QueryAttachmentsPanel
        attachments={[FILE]}
        attachQueryFile={noop}
        generateQueryUploadUrl={noop}
        getQueryAttachmentUrl={noop}
        queryId="query-1"
        removeQueryAttachment={noop}
      />
    ),
  };

  async function pressView(panel, onRequest) {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const errors = [];
    const noteError = (event) => {
      event.preventDefault();
      errors.push(event.message);
    };
    window.addEventListener("error", noteError);
    window.addEventListener("citius:document-preview", onRequest);
    await act(async () =>
      root.render(
        <parts.PortalToastProvider>
          <parts.PortalConfirmProvider>{panel()}</parts.PortalConfirmProvider>
        </parts.PortalToastProvider>
      )
    );
    const view = [...container.querySelectorAll("button")].find(
      (button) => button.textContent.trim() === "View"
    );
    await act(async () => view.click());
    window.removeEventListener("error", noteError);
    window.removeEventListener("citius:document-preview", onRequest);
    await act(async () => root.unmount());
    container.remove();
    return errors;
  }

  test.each(Object.entries(panels))("View of %s opens it, with no error", async (_name, panel) => {
    const asked = [];
    const errors = await pressView(panel, ({ detail }) => asked.push(detail.sourceUrl));
    expect(errors).toEqual([]);
    expect(asked).toHaveLength(1);
  });
});
