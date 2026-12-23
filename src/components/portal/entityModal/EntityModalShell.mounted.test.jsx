import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act, useState } from "react";
import { dialogIsGone, dialogIsIn, questionIsIn, until } from "../portalTestWaits";

const REDUCED_MOTION_QUERY = /prefers-reduced-motion:\s*reduce/;
const doNothing = () => undefined;
const hasNoPermission = () => false;

let createRoot;
let ConvexProvider;
let ConvexReactClient;
let EntityModal;
let PortalConfirmProvider;
let convexClient;

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citiusholidays.com/portal/queries",
});

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Element = dom.window.Element;
  globalThis.Node = dom.window.Node;
  globalThis.KeyboardEvent = dom.window.KeyboardEvent;
  globalThis.Event = dom.window.Event;
  globalThis.MouseEvent = dom.window.MouseEvent;
  globalThis.PointerEvent = dom.window.PointerEvent ?? dom.window.MouseEvent;
  globalThis.MutationObserver = dom.window.MutationObserver;
  globalThis.getComputedStyle = dom.window.getComputedStyle;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  dom.window.requestAnimationFrame = globalThis.requestAnimationFrame;
  dom.window.cancelAnimationFrame = globalThis.cancelAnimationFrame;
  const matchMedia = (query) => ({
    addEventListener: doNothing,
    addListener: doNothing,
    dispatchEvent: () => false,
    matches: REDUCED_MOTION_QUERY.test(String(query)),
    media: String(query),
    onchange: null,
    removeEventListener: doNothing,
    removeListener: doNothing,
  });
  dom.window.matchMedia = matchMedia;
  globalThis.matchMedia = matchMedia;
  ({ createRoot } = await import("react-dom/client"));
  ({ ConvexProvider, ConvexReactClient } = await import("convex/react"));
  convexClient = new ConvexReactClient("https://entity-modal-shell-test.convex.cloud", {
    logger: false,
  });
  ({ EntityModal } = await import("../EntityModal"));
  ({ PortalConfirmProvider } = await import("../PortalConfirmDialog"));
});

afterAll(async () => {
  await convexClient.close();
  dom.window.close();
});

function Harness({
  fieldErrors = {},
  form = {},
  isSaving = false,
  modalType = "proposal",
  queries = [],
  onClose,
  onSubmit,
  onUpdateForm = doNothing,
}) {
  const [modal, setModal] = useState(null);
  const close = () => {
    setModal(null);
    onClose();
  };
  const open = () => setModal(modalType);
  return (
    <>
      <button data-testid="entity-trigger" onClick={open} type="button">
        Open entity
      </button>
      <EntityModal
        access={{}}
        close={close}
        error=""
        fieldErrors={fieldErrors}
        form={form}
        has={hasNoPermission}
        isSaving={isSaving}
        modal={modal}
        patchForm={doNothing}
        pendingExpenseProofFiles={[]}
        pendingQueryFiles={[]}
        queries={queries}
        setPendingQueryFiles={doNothing}
        submit={onSubmit}
        updateForm={onUpdateForm}
      />
    </>
  );
}

function renderHarness(root, props) {
  return act(async () =>
    root.render(
      <ConvexProvider client={convexClient}>
        <PortalConfirmProvider>
          <Harness {...props} />
        </PortalConfirmProvider>
      </ConvexProvider>
    )
  );
}

async function verifyEntityClose(closeMethod) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  let closes = 0;
  await renderHarness(root, {
    onClose: () => {
      closes += 1;
    },
    onSubmit: doNothing,
  });
  const trigger = container.querySelector('[data-testid="entity-trigger"]');
  trigger.focus();
  await act(async () => trigger.click());
  await until(dialogIsIn);

  act(() => {
    if (closeMethod === "outside") {
      const backdrop = document.querySelector(".portal-entity-modal-backdrop");
      backdrop.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      backdrop.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    } else {
      document.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
    }
  });
  await until(() => dialogIsGone(trigger));
  expect(closes).toBe(1);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(document.activeElement).toBe(trigger);

  await act(async () => root.unmount());
  container.remove();
}

function DraftHarness({ onClose, pendingQueryFiles }) {
  const [modal, setModal] = useState("query");
  const [form, setForm] = useState({ clientName: "Cedar Labs" });
  const closeAfterSave = () => {
    setModal(null);
    setForm({ clientName: "Cedar Labs" });
  };
  const close = () => {
    onClose();
    closeAfterSave();
  };
  const reopen = () => setModal("query");
  const updateForm = (field, value) => setForm((current) => ({ ...current, [field]: value }));
  const patchForm = (patch) => setForm((current) => ({ ...current, ...patch }));
  return (
    <>
      <button data-testid="after-save" onClick={closeAfterSave} type="button">
        Saved
      </button>
      <button data-testid="reopen" onClick={reopen} type="button">
        Reopen
      </button>
      <EntityModal
        access={{}}
        close={close}
        error=""
        form={form}
        has={hasNoPermission}
        isSaving={false}
        modal={modal}
        patchForm={patchForm}
        pendingExpenseProofFiles={[]}
        pendingQueryFiles={pendingQueryFiles}
        setPendingQueryFiles={doNothing}
        submit={doNothing}
        updateForm={updateForm}
      />
    </>
  );
}

async function openDraft({ pendingQueryFiles = [] } = {}) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  let closes = 0;
  const recordClose = () => {
    closes += 1;
  };
  await act(async () =>
    root.render(
      <ConvexProvider client={convexClient}>
        <PortalConfirmProvider>
          <DraftHarness onClose={recordClose} pendingQueryFiles={pendingQueryFiles} />
        </PortalConfirmProvider>
      </ConvexProvider>
    )
  );
  await until(dialogIsIn);
  const dialog = () => document.querySelector('[role="dialog"]');
  const field = () =>
    [...dialog().querySelectorAll("input")].find((input) => input.value.startsWith("Cedar Labs"));
  const press = (selector) => act(async () => document.querySelector(selector).click());
  const closeWith = {
    cancel: () => press('[data-testid="portal-entity-modal-cancel"]'),
    escape: () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
    },
    header: () => press('[aria-label="Close dialog"]'),
    outside: async () => {
      const backdrop = document.querySelector(".portal-entity-modal-backdrop");
      backdrop.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      // A browser moves focus off the field between the press and the click.
      document.activeElement.blur();
      await new Promise((resolve) => setTimeout(resolve, 10));
      backdrop.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    },
  };
  return {
    close: async (method) => {
      await act(async () => closeWith[method]());
      await until(() => dialogIsGone() || questionIsIn());
    },
    closeAfterSave: async () => {
      await press('[data-testid="after-save"]');
      await until(() => dialogIsGone());
    },
    closes: () => closes,
    dialog,
    edit: async (value) => {
      const input = field();
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set.call(
        input,
        value
      );
      await act(async () => input.dispatchEvent(new Event("input", { bubbles: true })));
    },
    field,
    reopen: async () => {
      await press('[data-testid="reopen"]');
      await until(dialogIsIn);
    },
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

describe("Mounted entity modal shell", () => {
  test("Focuses the first inline-invalid field without creating a modal error alert", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const validationProps = {
      form: { category: "", expenseType: "office" },
      modalType: "expense",
      onClose: doNothing,
      onSubmit: doNothing,
    };
    await renderHarness(root, validationProps);
    await act(async () => container.querySelector('[data-testid="entity-trigger"]').click());
    await until(dialogIsIn);
    await renderHarness(root, {
      ...validationProps,
      fieldErrors: { category: "Select Category." },
    });
    await until(() => document.activeElement?.getAttribute("aria-invalid") === "true");

    const invalid = document.querySelector('[role="combobox"][aria-invalid="true"]');
    expect(invalid?.textContent).toContain("Select category");
    expect(document.activeElement).toBe(invalid);
    expect(document.querySelector("#portal-entity-modal-error")).toBeNull();

    await act(async () => root.unmount());
    container.remove();
  });

  test("Starts in the first field that can be typed in, not in a fixed Job Card", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await renderHarness(root, {
      form: { entityId: "hotels_1", hotelName: "Shinjuku Garden Hotel", jobCardId: "jobCards_1" },
      modalType: "hotel",
      onClose: doNothing,
      onSubmit: doNothing,
    });
    await act(async () => container.querySelector('[data-testid="entity-trigger"]').click());
    await until(dialogIsIn);
    expect(document.activeElement.value).toBe("Shinjuku Garden Hotel");
    await act(async () => root.unmount());
    container.remove();
  });

  test("Totals an expense in the currency chosen on the form", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const expenseProps = { modalType: "expense", onClose: doNothing, onSubmit: doNothing };
    const form = { cardAmount: "300", cashAmount: "200", expenseType: "office" };
    await renderHarness(root, { ...expenseProps, form: { ...form, currency: "USD" } });
    await act(async () => container.querySelector('[data-testid="entity-trigger"]').click());
    await until(dialogIsIn);
    expect(document.body.textContent).toContain("Total AmountUSD 500");

    await renderHarness(root, { ...expenseProps, form });
    expect(document.body.textContent).toContain("Total AmountINR 500");

    await act(async () => root.unmount());
    container.remove();
  });

  test("Preserves the shell geometry, responsive recipes, semantic labelling, and focus loop", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await renderHarness(root, { onClose: doNothing, onSubmit: doNothing });
    const trigger = container.querySelector('[data-testid="entity-trigger"]');
    trigger.focus();
    await act(async () => trigger.click());
    await until(dialogIsIn);

    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog.hasAttribute("data-starting-style")).toBe(false);
    expect(getComputedStyle(dialog).opacity).not.toBe("0");
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(document.getElementById(dialog.getAttribute("aria-labelledby"))?.textContent).toBe(
      "Create Proposal"
    );
    expect(dialog.tagName).toBe("FORM");
    expect(dialog.className).toContain("max-w-3xl");
    expect(dialog.className).toContain("max-h-[90vh]");
    expect(dialog.className).toContain("max-sm:h-[100dvh]");
    expect(dialog.className).toContain("pointer-events-auto");
    expect(dialog.parentElement.className).toContain("z-[80]");
    expect(document.querySelector(".portal-entity-modal-backdrop")).not.toBeNull();
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(dialog.textContent).toContain(
      "Add costs, tax, itinerary details, and the Proposal Doc."
    );
    expect(dialog.textContent).not.toContain("Proposal details");
    expect([...dialog.querySelectorAll("fieldset > legend")].map((h) => h.textContent)).toEqual([
      "Linked trip",
      "Costs and selling price",
      "Itinerary",
    ]);

    const [beforeGuard, afterGuard] = dialog.parentElement.querySelectorAll(
      '[data-base-ui-focus-guard][data-type="inside"]'
    );
    const cancel = dialog.querySelector('[data-testid="portal-entity-modal-cancel"]');
    const save = dialog.querySelector('[data-testid="portal-entity-modal-save"]');
    act(() => beforeGuard.focus());
    await until(() => document.activeElement === save);
    expect(document.activeElement).toBe(save);
    act(() => afterGuard.focus());
    await until(() => ![save, afterGuard].includes(document.activeElement));
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(cancel.className).toContain("max-sm:w-full");
    expect(save.className).toContain("max-sm:w-full");

    await act(async () => root.unmount());
    container.remove();
  });

  test("Fills a phone screen for every size of form", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await renderHarness(root, {
      modalType: "approvalDecide",
      onClose: doNothing,
      onSubmit: doNothing,
    });
    await act(async () => container.querySelector('[data-testid="entity-trigger"]').click());
    await until(dialogIsIn);
    const dialog = document.querySelector('[data-testid="portal-entity-modal"]');
    expect(dialog.className).toContain("max-w-md");
    expect(dialog.className).toContain("max-sm:h-[100dvh]");

    await act(async () => root.unmount());
    container.remove();
  });

  test("The window for a decision names its request and says that a note is required", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const request = "APR-0216 · Transport expense · Asha · USD 14,990";
    await renderHarness(root, {
      form: { _decidedRequest: request, approvalStatus: "Rejected", decisionNote: "" },
      modalType: "approvalDecide",
      onClose: doNothing,
      onSubmit: doNothing,
    });
    await act(async () => container.querySelector('[data-testid="entity-trigger"]').click());
    await until(dialogIsIn);
    const dialog = document.querySelector('[role="dialog"]');
    expect(document.getElementById(dialog.getAttribute("aria-describedby")).textContent).toBe(
      request
    );
    expect(dialog.textContent).toContain("A note is required.");
    expect(dialog.textContent).not.toContain("when needed");

    await act(async () => root.unmount());
    container.remove();
  });

  test("The window that rejects an expense says so, and its button keeps its width while it saves", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const props = { modalType: "expenseReject", onClose: doNothing, onSubmit: doNothing };
    await renderHarness(root, props);
    await act(async () => container.querySelector('[data-testid="entity-trigger"]').click());
    await until(dialogIsIn);
    const dialog = document.querySelector('[role="dialog"]');
    const button = dialog.querySelector('[data-testid="portal-entity-modal-save"]');
    // Every label lies in the button, shown or waiting, and the widest one sets the width.
    const labels = () =>
      [...button.querySelectorAll("span > span")].map(
        (label) => label.textContent || label.dataset.label
      );
    expect(document.getElementById(dialog.getAttribute("aria-labelledby")).textContent).toBe(
      "Reject expense"
    );
    expect(button.textContent).toBe("Reject");
    const atRest = labels();
    expect(atRest).toContain("Rejecting…");
    await renderHarness(root, { ...props, isSaving: true });
    expect(button.textContent).toBe("Rejecting…");
    expect(labels()).toEqual(atRest);
    await act(async () => root.unmount());
    container.remove();
  });

  test("Focuses the popup itself when no preferred field exists", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await renderHarness(root, {
      modalType: "unknown",
      onClose: doNothing,
      onSubmit: doNothing,
    });
    const trigger = container.querySelector('[data-testid="entity-trigger"]');
    trigger.focus();
    await act(async () => trigger.click());
    await until(dialogIsIn);

    const dialog = document.querySelector('[data-testid="portal-entity-modal"]');
    expect(dialog.getAttribute("tabindex")).toBe("-1");
    expect(document.activeElement).toBe(dialog);

    await act(async () => root.unmount());
    container.remove();
  });

  test("Closes through outside interaction and Escape and restores the opener", async () => {
    await verifyEntityClose("outside");
    await verifyEntityClose("escape");
  });

  for (const closeMethod of ["escape", "outside", "cancel", "header"]) {
    test(`Asks before ${closeMethod} discards an edited form and keeps it by default`, async () => {
      const view = await openDraft();
      await view.edit("Cedar Labs Mumbai");
      await view.close(closeMethod);
      const alert = document.querySelector('[role="alertdialog"]');
      expect(alert?.textContent).toContain("Discard changes?");
      expect(document.activeElement?.textContent).toBe("Keep editing");

      act(() => {
        document.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
      });
      await until(dialogIsIn);
      expect(document.querySelector('[role="alertdialog"]')).toBeNull();
      expect(view.closes()).toBe(0);
      expect(view.field().value).toBe("Cedar Labs Mumbai");
      expect(view.dialog().contains(document.activeElement)).toBe(true);

      await view.close(closeMethod);
      await act(async () =>
        document.querySelector('[data-testid="portal-confirm-submit"]').click()
      );
      await until(() => dialogIsGone());
      expect(view.closes()).toBe(1);
      expect(document.querySelector('[role="dialog"]')).toBeNull();
      await view.unmount();
    });
  }

  test("Closes at once when an edit was undone, and asks when only a file was chosen", async () => {
    const view = await openDraft();
    await view.edit("Cedar Labs Mumbai");
    await view.edit("Cedar Labs");
    await view.close("escape");
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(view.closes()).toBe(1);
    await view.unmount();

    const withFile = await openDraft({ pendingQueryFiles: [{ name: "brief.pdf", size: 10 }] });
    await withFile.close("escape");
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    expect(withFile.closes()).toBe(0);
    await withFile.unmount();
  });

  test("Never asks when a saved form closes, and starts the next record clean", async () => {
    const view = await openDraft();
    await view.edit("Cedar Labs Mumbai");
    await view.closeAfterSave();
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await view.reopen();
    await view.close("escape");
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await view.unmount();
  });

  test("Preserves form submission and saving guards", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    let submits = 0;
    const onSubmit = (event) => {
      event.preventDefault();
      submits += 1;
    };
    await renderHarness(root, { isSaving: true, onClose: doNothing, onSubmit });
    await act(async () => container.querySelector('[data-testid="entity-trigger"]').click());
    await until(dialogIsIn);
    const dialog = document.querySelector('[role="dialog"]');
    const save = dialog.querySelector('[data-testid="portal-entity-modal-save"]');
    expect(save.disabled).toBe(true);
    act(() => {
      dialog.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(submits).toBe(0);

    await act(async () => root.unmount());
    container.remove();
  });

  test("Keeps pending and saved forms stable until the command settles", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    let closes = 0;
    const props = {
      form: { clientName: "Cedar Labs" },
      onClose: () => {
        closes += 1;
      },
      onSubmit: doNothing,
      queries: [
        { clientName: "Synthetic A", id: "query-a", queryCode: "Q-A" },
        { clientName: "Synthetic B", id: "query-b", queryCode: "Q-B" },
      ],
    };
    await renderHarness(root, props);
    await act(async () => container.querySelector('[data-testid="entity-trigger"]').click());
    await until(dialogIsIn);
    const verifyPending = async (state) => {
      await renderHarness(root, { ...props, ...state });
      const dialog = document.querySelector('[role="dialog"]');
      expect(dialog.getAttribute("aria-busy")).toBe("true");
      expect(dialog.querySelector("input").matches(":disabled")).toBe(true);
      const choices = [...dialog.querySelectorAll('[role="checkbox"]')];
      expect(choices).toHaveLength(2);
      expect(
        choices.every(
          (choice) => choice.getAttribute("aria-disabled") === "true" || choice.matches(":disabled")
        )
      ).toBe(true);
      expect(dialog.querySelector('[data-testid="portal-entity-modal-save"]').disabled).toBe(true);
      expect(dialog.querySelector('[data-testid="portal-entity-modal-cancel"]').disabled).toBe(
        true
      );
      expect(dialog.querySelector('[aria-label="Close dialog"]').disabled).toBe(true);
      act(() => {
        document.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
      });
      expect(closes).toBe(0);
      expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    };
    await verifyPending({ isSaving: true });
    await renderHarness(root, props);
    expect(document.querySelector('[role="dialog"] input').matches(":disabled")).toBe(false);
    await act(async () =>
      document.querySelector('[data-testid="portal-entity-modal-cancel"]').click()
    );
    expect(closes).toBe(1);
    await act(async () => root.unmount());
    container.remove();
  });

  test("Pending Staff saves disable role and additional-alert choices without changing their values", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const changes = [];
    await renderHarness(root, {
      form: { emailAlertRoles: ["Sales"], staffName: "Synthetic staff", staffRoles: ["Admin"] },
      isSaving: true,
      modalType: "staff",
      onClose: doNothing,
      onSubmit: doNothing,
      onUpdateForm: (...args) => changes.push(args),
    });
    await act(async () => container.querySelector('[data-testid="entity-trigger"]').click());
    await until(dialogIsIn);
    const choices = [...document.querySelectorAll('[role="dialog"] [role="checkbox"]')];
    expect(choices.length).toBeGreaterThan(20);
    expect(choices.every((choice) => choice.getAttribute("aria-disabled") === "true")).toBe(true);
    await act(async () => choices[0].click());
    expect(changes).toEqual([]);
    await act(async () => root.unmount());
    container.remove();
  });

  test("Keeps select options clickable above the modal backdrop", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const updates = [];
    await renderHarness(root, {
      form: { category: "", expenseType: "office" },
      modalType: "expense",
      onClose: doNothing,
      onSubmit: doNothing,
      onUpdateForm: (field, value) => updates.push([field, value]),
    });
    await act(async () => container.querySelector('[data-testid="entity-trigger"]').click());
    await until(dialogIsIn);

    const category = Array.from(document.querySelectorAll('[role="combobox"]')).find((control) =>
      control.textContent.includes("Select category")
    );
    await act(async () => {
      category.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
      category.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
      category.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
      await Promise.resolve();
    });
    const findOption = () =>
      Array.from(document.body.querySelectorAll('[role="option"]')).find((candidate) =>
        candidate.textContent.includes("F&B")
      );
    await until(findOption);
    const option = findOption();
    expect(option).not.toBeNull();
    expect(option.closest('[data-slot="select-popup"]')?.parentElement.className).toContain(
      "pointer-events-auto"
    );
    await act(async () => option.click());
    expect(updates[0]?.[0]).toBe("category");
    expect(updates[0]?.[1]).toBe("F&B");

    await act(async () => root.unmount());
    container.remove();
  });

  test("Keeps New Query guidance concise without changing labels or required semantics", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await renderHarness(root, {
      form: { travelInBatches: "No" },
      modalType: "query",
      onClose: doNothing,
      onSubmit: doNothing,
    });
    await act(async () => container.querySelector('[data-testid="entity-trigger"]').click());
    await until(dialogIsIn);

    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("Identify the client and enquiry source.");
    expect(dialog?.textContent).toContain(
      "Summarize the request for initial Sales and Contracting review."
    );
    expect(dialog?.textContent).toContain("Choose the initial Contracting and Ticketing handoff.");
    expect(dialog?.textContent).not.toContain("Required fields are marked with an asterisk");
    expect(dialog?.textContent).not.toContain(
      "Capture the client, trip brief, and delivery handoff."
    );
    expect(dialog?.textContent).toContain("Client / Company");
    expect(dialog?.textContent).toContain("Budget per Person (INR, pre-tax)");
    expect(dialog?.textContent).not.toContain("01 · Enquiry");
    expect(dialog?.querySelector("[required]")).not.toBeNull();

    await act(async () => root.unmount());
    container.remove();
  });
});
