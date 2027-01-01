import { afterAll, afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { JSDOM } from "jsdom";
import { act, useState } from "react";
import { lateCode } from "@/lib/portal/lateCode";
import { getPermissionsForRoles } from "@/lib/portal/permissions";
import { questionIsIn, until } from "../portalTestWaits";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citius.test/portal/tickets?jc=job-two",
});
const noop = () => undefined;
const calls = [];
let resolveSave;
let rejectSave;
/** The code that saves a form, as this page has it: there already, on its way, or not coming. */
let submission;
let loadedSubmission;
let unmount = noop;
let model;
/** Another page opens: this one is gone, and the notices stay. */
let leavePage = noop;
let onRender = noop;
const jobs = [
  { clientName: "Alpha", id: "job-one", jobCode: "JC-001" },
  { clientName: "Bravo", id: "job-two", jobCode: "JC-002", travelStartDate: "2026-11-03" },
];

beforeAll(async () => {
  ({ modalSubmission: loadedSubmission } = await import("@/lib/portal/modalSubmission"));
  await loadedSubmission.load();
  submission = loadedSubmission;
  mock.module("@/lib/portal/modalSubmission", () => ({
    modalSubmission: {
      ahead: () => submission.ahead(),
      load: () => submission.load(),
      read: () => submission.read(),
    },
  }));
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  for (const key of [
    "window",
    "document",
    "HTMLElement",
    "Element",
    "Node",
    "Event",
    "MutationObserver",
  ]) {
    globalThis[key] = key === "window" ? dom.window : dom.window[key];
  }
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  mock.module("next/navigation", () => ({
    usePathname: () => "/portal/tickets",
    useRouter: () => ({ prefetch: noop, push: noop, replace: noop }),
  }));
  mock.module("convex/react", () => ({
    useAction: () => async () => undefined,
    useConvex: () => undefined,
    useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
    useMutation: (reference) => (args) => {
      calls.push({ args, name: getFunctionName(reference) });
      return new Promise((resolve, reject) => {
        resolveSave = resolve;
        rejectSave = reject;
      });
    },
    usePaginatedQuery: (reference, args) => ({
      loadMore: noop,
      results:
        args !== "skip" && getFunctionName(reference) === "crm/jobCards:listPage" ? jobs : [],
      status: "Exhausted",
    }),
    useQuery: () => undefined,
  }));
});
afterEach(async () => {
  await unmount();
  unmount = noop;
  submission = loadedSubmission;
});
afterAll(() => {
  mock.restore();
  dom.window.close();
});

async function mount() {
  calls.length = 0;
  const { createRoot } = await import("react-dom/client");
  const { PortalAccessProvider } = await import("../PortalAccessContext");
  const { PortalToastProvider } = await import("../PortalToast");
  const { PortalConfirmProvider } = await import("../PortalConfirmDialog");
  const { usePortalWorkspaceState } = await import("../usePortalWorkspaceState");
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  function Page() {
    const [here, setHere] = useState(true);
    leavePage = () => setHere(false);
    return here ? <Workspace /> : null;
  }
  function Workspace() {
    model = usePortalWorkspaceState("tickets", new URLSearchParams(window.location.search));
    onRender(model);
    return null;
  }
  await act(async () =>
    root.render(
      <PortalAccessProvider
        access={{ allowed: true, permissions: getPermissionsForRoles(["Admin"]), roles: ["Admin"] }}
      >
        <PortalToastProvider>
          <PortalConfirmProvider>
            <Page />
          </PortalConfirmProvider>
        </PortalToastProvider>
      </PortalAccessProvider>
    )
  );
  unmount = async () => {
    await act(async () => root.unmount());
    container.remove();
  };
}
const event = () => ({ preventDefault: noop });
const noticeTexts = () =>
  [...document.querySelectorAll("[aria-live] [data-sonner-toast]")].map(
    (toast) => toast.querySelector(".portal-sonner-title").textContent
  );
async function confirmations() {
  await until(() => document.querySelector("[aria-live] [data-sonner-toast]"));
  return noticeTexts();
}

test("Uses the current Job Card, sends one command and closes with a Saved message at once", async () => {
  await mount();
  await act(async () => model.chrome.header.openModal("traveller", { fullName: "Avery Rao" }));
  expect(model.modal.form.jobCardId).toBe("job-two");
  expect(model.modal.form.travelDate).toBe("2026-11-03");
  let pending;
  await act(() => {
    pending = model.modal.submit(event());
    model.modal.submit(event());
  });
  expect(calls).toHaveLength(1);
  expect(calls[0].name).toBe("crm/travellers:create");
  expect(calls[0].args).toMatchObject({ fullName: "Avery Rao", jobCardId: "job-two" });
  await act(() => {
    model.modal.closeModal();
    model.modal.updateForm("fullName", "Late edit");
    model.chrome.header.openModal("pnr");
  });
  expect(model.modal.modal).toBe("traveller");
  expect(model.modal.form.fullName).toBe("Avery Rao");
  const submitFromOpenDialog = model.modal.submit;
  await act(async () => {
    resolveSave("saved-traveller");
    const finished = await Promise.race([
      pending.then(() => "closed"),
      new Promise((resolve) => setTimeout(resolve, 100, "still waiting")),
    ]);
    expect(finished).toBe("closed");
    // The dialog is still on screen here: React has not painted the closed state yet.
    await submitFromOpenDialog(event());
  });
  expect(calls).toHaveLength(1);
  expect(model.modal.modal).toBeNull();
  expect(model.modal.isSaving).toBe(false);
  expect(await confirmations()).toEqual(["Saved"]);
  await act(async () => model.chrome.header.openModal("traveller", { fullName: "Next traveller" }));
  expect(model.modal.modal).toBe("traveller");
});

for (const [rejectAs, command] of [
  ["manager", "crm/finance:decideExpenseManager"],
  ["finance", "crm/finance:decideExpenseFinance"],
]) {
  test(`Says that the expense is rejected after the ${rejectAs} rejects it`, async () => {
    await mount();
    await act(async () =>
      model.chrome.header.openModal("expenseReject", {
        decisionNote: "Not a work trip.",
        expenseId: "expense-one",
        rejectAs,
      })
    );
    let pending;
    await act(() => {
      pending = model.modal.submit(event());
    });
    expect(calls.map(({ name }) => name)).toEqual([command]);
    await act(async () => {
      resolveSave({ id: "expense-one" });
      await pending;
    });
    expect(await confirmations()).toEqual(["Expense rejected."]);
  });
}

test("Retains the failed draft and permits an explicit corrected retry", async () => {
  await mount();
  await act(async () => model.chrome.header.openModal("traveller", { fullName: "Avery Rao" }));
  let pending;
  await act(() => {
    pending = model.modal.submit(event());
  });
  await act(async () => {
    rejectSave(new Error("Sample service unavailable"));
    await pending;
  });
  expect(model.modal.modal).toBe("traveller");
  expect(model.modal.form.fullName).toBe("Avery Rao");
  expect(model.modal.error).toBe("Sample service unavailable");
  expect(noticeTexts()).toEqual([]);
  expect(model.modal.isSaving).toBe(false);
  await act(async () => model.modal.updateForm("fullName", "Avery Rao corrected"));
  await act(() => {
    pending = model.modal.submit(event());
  });
  expect(calls).toHaveLength(2);
  expect(calls[1].args).toMatchObject({ fullName: "Avery Rao corrected", jobCardId: "job-two" });
  await act(async () => {
    resolveSave("saved-traveller");
    await pending;
  });
  expect(model.modal.modal).toBeNull();
});

const NO_ACCESS = "You do not have access to change this. Ask Operations or an Admin.";

test("Says in words that the server refuses a save, in the form that stays open", async () => {
  await mount();
  await act(async () => model.chrome.header.openModal("traveller", { fullName: "Avery Rao" }));
  await act(async () => {
    const pending = model.modal.submit(event());
    await until(() => calls.length === 1);
    rejectSave(new ConvexError("FORBIDDEN"));
    await pending;
  });
  expect(model.modal.error).toBe(NO_ACCESS);
  expect(model.modal.form.fullName).toBe("Avery Rao");
});

test("Says in words that the server refuses to delete the selected rows", async () => {
  await mount();
  const remove = () => Promise.reject(new ConvexError("FORBIDDEN"));
  const { deleteSelected } = model.route.content.props;
  let asked;
  await act(() => {
    asked = deleteSelected(2, "traveller", remove, () => ({}));
  });
  await until(questionIsIn);
  // Held for as long as a delete asks for.
  await act(() => {
    document
      .querySelector('[data-testid="portal-confirm-hold"]')
      .dispatchEvent(new dom.window.PointerEvent("pointerdown", { bubbles: true, pointerId: 1 }));
  });
  await until(() => document.querySelector('[role="alert"]')?.textContent === NO_ACCESS);
  expect(await confirmations()).toEqual([NO_ACCESS]);
  expect(document.body.textContent).not.toContain("FORBIDDEN");
  const cancel = [...document.querySelectorAll('[role="alertdialog"] button')].find(
    ({ textContent }) => textContent === "Cancel"
  );
  await act(() => cancel.click());
  expect(await asked).toBe(false);
});

/** The page opened a moment ago: what saves the form comes when `arrive` is called, or fails with `fail`. */
async function openWhileCodeIsOnItsWay(form) {
  const code = await loadedSubmission.load();
  const { promise, reject: fail, resolve } = Promise.withResolvers();
  submission = lateCode(() => promise);
  await mount();
  await act(async () => model.chrome.header.openModal("traveller", form));
  let pending;
  await act(() => {
    pending = model.modal.submit(event());
  });
  return {
    arrive: () => act(async () => resolve(code)),
    fail: () =>
      act(async () => {
        fail(new Error("offline"));
        await pending;
      }),
    saved: () =>
      act(async () => {
        resolveSave("saved-traveller");
        await pending;
      }),
  };
}

test("Is saving from the press while the code that saves is on its way: it stays open and sends once", async () => {
  const page = await openWhileCodeIsOnItsWay({ fullName: "Avery Rao" });
  // What the dialog locks its fields, its buttons and its way out with.
  expect(model.modal.isSaving).toBe(true);
  await act(() => {
    model.modal.closeModal();
    model.modal.updateForm("fullName", "Late edit");
    model.modal.submit(event());
  });
  expect(model.modal.modal).toBe("traveller");
  expect(calls).toHaveLength(0);
  await page.arrive();
  expect(model.modal.isSaving).toBe(true);
  expect(calls).toHaveLength(1);
  expect(calls[0].args).toMatchObject({ fullName: "Avery Rao", jobCardId: "job-two" });
  await page.saved();
  expect(model.modal.modal).toBeNull();
  expect(model.modal.isSaving).toBe(false);
});

test("Is free again with its text when the code that saves does not come", async () => {
  const page = await openWhileCodeIsOnItsWay({ fullName: "Avery Rao" });
  expect(model.modal.isSaving).toBe(true);
  await page.fail();
  expect(model.modal.isSaving).toBe(false);
  expect(model.modal.error).toContain("could not be loaded");
  expect(model.modal.form.fullName).toBe("Avery Rao");
  await act(async () => model.modal.updateForm("fullName", "Avery Rao corrected"));
  expect(model.modal.form.fullName).toBe("Avery Rao corrected");
  await act(async () => model.modal.closeModal());
  expect(model.modal.modal).toBeNull();
  expect(calls).toHaveLength(0);
});

test("Is free again with its field errors when it is refused after that wait", async () => {
  const page = await openWhileCodeIsOnItsWay({ fullName: "" });
  expect(model.modal.isSaving).toBe(true);
  await page.arrive();
  expect(model.modal.isSaving).toBe(false);
  expect(Object.keys(model.modal.fieldErrors)).toContain("fullName");
  expect(calls).toHaveLength(0);
  await act(async () => model.modal.updateForm("fullName", "Avery Rao"));
  expect(model.modal.form.fullName).toBe("Avery Rao");
});

test("Never looks as if it saves when a form is refused and the code is there", async () => {
  await mount();
  await act(async () => model.chrome.header.openModal("traveller", { fullName: "" }));
  const shown = [];
  onRender = ({ modal }) => shown.push(modal.isSaving);
  await act(async () => model.modal.submit(event()));
  onRender = noop;
  expect(Object.keys(model.modal.fieldErrors)).toContain("fullName");
  expect(shown.length).toBeGreaterThan(0);
  expect(shown).not.toContain(true);
});

/** Presses Save and lets the server answer, or refuse. */
async function pressSave(answer) {
  let pending;
  await act(() => {
    pending = model.modal.submit(event());
  });
  await act(async () => {
    answer();
    await pending;
  });
}

test("Tells the second person what a colleague saved, keeps their text and saves it on purpose", async () => {
  await mount();
  await act(async () =>
    model.chrome.header.openModal("invoice", {
      dueDate: "2027-01-15",
      entityId: "invoice-one",
      expectedAmount: "100000",
      invoiceNumber: "INV-1",
      jobCardId: "job-one",
      receivedAmount: "0",
    })
  );
  await act(async () => model.modal.updateForm("receivedAmount", "20000"));
  const message = "“Received Amount” is now INR 50,000.";
  await pressSave(() =>
    resolveSave({ changedMeanwhile: { message, now: { receivedAmount: 50_000 } } })
  );
  expect(calls[0].args).toEqual({
    answersClash: true,
    invoiceId: "invoice-one",
    receivedAmount: 20_000,
    seen: { receivedAmount: 0 },
  });
  expect(model.modal.error).toBe(message);
  // The form says it, so no notice is left behind for after the next save.
  expect(noticeTexts()).toEqual([]);
  expect(model.modal.modal).toBe("invoice");
  expect(model.modal.isSaving).toBe(false);
  expect(model.modal.form.receivedAmount).toBe("20000");

  await pressSave(() => resolveSave({ id: "invoice-one" }));
  expect(calls[1].args.seen).toEqual({ receivedAmount: 50_000 });
  expect(model.modal.modal).toBeNull();
});

test("Says in a notice that a save failed when its page has gone meanwhile", async () => {
  await mount();
  await act(async () => model.chrome.header.openModal("traveller", { fullName: "Avery Rao" }));
  let pending;
  await act(() => {
    pending = model.modal.submit(event());
  });
  await act(async () => leavePage());
  await act(async () => {
    rejectSave(new Error("Sample service unavailable"));
    await pending;
  });
  expect(await confirmations()).toEqual(["Sample service unavailable"]);
});

test.each([
  ["is refused", async () => ({ ok: false })],
  ["never gets through", () => Promise.reject(new TypeError("Failed to fetch"))],
])("Makes one expense when its bill %s and Save is pressed again", async (_how, answer) => {
  const upload = spyOn(globalThis, "fetch").mockImplementation(answer);
  await mount();
  await act(async () =>
    model.chrome.header.openModal("expense", {
      cardAmount: "500",
      category: "Hotel",
      expenseDate: "2026-12-20",
      expenseType: "office",
      paidBy: "Asha",
    })
  );
  await act(async () => model.modal.setPendingExpenseProofFiles([new File(["x"], "bill.pdf")]));
  await pressSave(() => resolveSave({ id: "expense-one" }));
  expect(model.modal.error).toBe(
    "The expense is saved, but the file is not. bill.pdf did not arrive. Save again to send it."
  );
  expect(model.modal.form.entityId).toBe("expense-one");
  expect(model.modal.pendingExpenseProofFiles.map(({ name }) => name)).toEqual(["bill.pdf"]);

  upload.mockImplementation(async () => ({ json: async () => ({ storageId: "file" }), ok: true }));
  await pressSave(noop);
  expect(calls.map(({ name }) => name)).toEqual(["crm/finance:createExpense"]);
  expect(model.modal.modal).toBeNull();
  // Nothing of the first press is left beside it.
  expect(await confirmations()).toEqual(["Saved"]);
  upload.mockRestore();
});
