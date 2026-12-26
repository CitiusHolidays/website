import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { act, lazy, Suspense } from "react";
import { getPermissionsForRoles } from "@/lib/portal/permissions";
import { dialogIsGone, dialogIsIn, questionIsIn, until } from "./portalTestWaits";
import {
  findButton,
  installPortalDom,
  typeInto,
} from "./workspace/officeCheckIn/officeCheckInTestHarness";

const dom = installPortalDom("https://citius.test/portal/travellers?jc=job-one");
const nothing = () => undefined;
const router = { prefetch: nothing, push: nothing, replace: nothing };
const JOBS = [{ clientName: "Alpha", id: "job-one", jobCode: "JC-001" }];
const SCAN = { fullName: "Mira Shah", id: "traveller-1" };

let createRoot;
let finishSave;
let modules;
let model;
let unmount;

/** Stands in for the movement of a closing window: it stays on the page until `finish`. */
let exit = null;
function holdExits() {
  let finish;
  const finished = new Promise((resolve) => {
    finish = resolve;
  });
  exit = { finished, playState: "running" };
  return async () => {
    exit = null;
    await act(async () => finish());
  };
}

beforeAll(async () => {
  dom.window.HTMLElement.prototype.getAnimations = function getAnimations() {
    return exit && this.hasAttribute("data-ending-style") ? [exit] : [];
  };
  mock.module("next/navigation", () => ({
    usePathname: () => "/portal/travellers",
    useRouter: () => router,
  }));
  mock.module("next/dynamic", () => ({
    default: (load) => {
      const Loaded = lazy(() => load().then((component) => ({ default: component })));
      return (props) => (
        <Suspense>
          <Loaded {...props} />
        </Suspense>
      );
    },
  }));
  mock.module("convex/react", () => ({
    useAction: () => nothing,
    useConvex: () => ({ query: nothing }),
    useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
    useMutation: () => () =>
      new Promise((resolve) => {
        finishSave = resolve;
      }),
    usePaginatedQuery: (_reference, args) => ({
      loadMore: nothing,
      results: args === "skip" ? [] : JOBS,
      status: "Exhausted",
    }),
    useQueries: () => ({}),
    useQuery: () => undefined,
  }));
  const loaded = await Promise.all([
    import("react-dom/client"),
    import("motion/react"),
    import("./PortalAccessContext"),
    import("./PortalConfirmDialog"),
    import("./PortalToast"),
    import("./usePortalWorkspaceState"),
    import("./workspace/modals/PortalWorkspaceSpreadsheetModals"),
    import("./workspace/operations/PassportUpload"),
    import("./workspace/modals/spreadsheetModalShell"),
    import("./workspace/modals/ImportReconciliationModal"),
    import("@/lib/portal/pageLeave"),
  ]);
  [{ createRoot }] = loaded;
  modules = Object.assign({}, ...loaded.slice(1));
});
afterEach(async () => {
  exit = null;
  await unmount?.();
  unmount = undefined;
});
afterAll(() => {
  mock.restore();
  dom.window.close();
});

/** The workspace's own state and dialogs, as the Travellers page has them. */
async function openPage(extra = null) {
  const {
    domAnimation,
    LazyMotion,
    PortalAccessProvider,
    PortalConfirmProvider,
    PortalToastProvider,
    PortalWorkspaceSpreadsheetModals,
    usePortalWorkspaceState,
  } = modules;
  function Workspace() {
    model = usePortalWorkspaceState("travellers", new URLSearchParams(window.location.search));
    return <PortalWorkspaceSpreadsheetModals workspace={model.modal} />;
  }
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const access = {
    allowed: true,
    permissions: getPermissionsForRoles(["Admin"]),
    roles: ["Admin"],
  };
  const show = (more) =>
    act(async () =>
      root.render(
        <LazyMotion features={domAnimation}>
          <PortalAccessProvider access={access}>
            <PortalToastProvider>
              <PortalConfirmProvider>
                <button data-testid="opener" type="button">
                  Open
                </button>
                <Workspace />
                {more}
              </PortalConfirmProvider>
            </PortalToastProvider>
          </PortalAccessProvider>
        </LazyMotion>
      )
    );
  unmount = async () => {
    await act(async () => root.unmount());
    container.remove();
  };
  await show(extra);
  container.querySelector('[data-testid="opener"]').focus();
  return show;
}

const open = async (modal, initial) => {
  await act(async () => model.chrome.header.openModal(modal, initial));
  await until(dialogIsIn);
};
const dialogs = () => [...document.querySelectorAll('[role="dialog"]')];
const named = (name) => dialogs().find((dialog) => dialog.querySelector(`input[value="${name}"]`));
const retype = (dialog, from, to) =>
  act(async () => typeInto(dom, dialog.querySelector(`input[value="${from}"]`), to));
const press = (scope, name) => act(async () => findButton(scope, name).click());
/** What the window shows: its words, its width, and what is typed in it. */
const looksOf = (dialog) => ({
  fields: [...dialog.querySelectorAll("input")].map((input) => input.value),
  text: dialog.textContent,
  width: dialog.className,
});

test("a saved form keeps its words, fields and saving button until its window has gone", async () => {
  await openPage();
  await open("traveller", { fullName: "Avery Rao" });
  const [dialog] = dialogs();
  let saving;
  await act(() => {
    saving = model.modal.submit({ preventDefault: nothing });
  });
  const before = looksOf(dialog);
  expect(before.fields).toContain("Avery Rao");
  const saveButton = dialog.querySelector('[data-testid="portal-entity-modal-save"]');
  expect(saveButton.disabled).toBe(true);

  const finishExit = holdExits();
  await act(async () => {
    finishSave("saved");
    await saving;
  });
  await until(() => dialog.hasAttribute("data-ending-style"));
  expect(model.modal.modal).toBeNull();
  expect(looksOf(dialog)).toEqual(before);
  expect(saveButton.disabled).toBe(true);
  expect(dialog.hasAttribute("inert")).toBe(true);

  await finishExit();
  await until(dialogIsGone);
  expect(dialogs()).toHaveLength(0);
});

test("another record's form opens over the one that is leaving, and neither takes the other's text", async () => {
  await openPage();
  await open("traveller", { fullName: "Avery Rao" });
  const [first] = dialogs();
  const finishExit = holdExits();
  await press(first, "Cancel");
  await until(() => first.hasAttribute("data-ending-style"));

  await act(async () => model.chrome.header.openModal("traveller", { fullName: "Bina Das" }));
  await until(() => named("Bina Das"));
  const second = named("Bina Das");
  expect(second).not.toBe(first);
  expect(named("Avery Rao")).toBe(first);

  await retype(second, "Bina Das", "Bina Dasgupta");
  expect(named("Avery Rao")).toBe(first);
  await finishExit();
  await until(() => !first.isConnected);
  expect(model.modal.form.fullName).toBe("Bina Dasgupta");
  expect(dialogs()).toHaveLength(1);
  expect(dialogs()[0]).toBe(second);

  // The new form knows its own changes, so closing it asks.
  await press(second, "Cancel");
  await until(questionIsIn);
  await press(document.querySelector('[role="alertdialog"]'), "Keep editing");
  await until(dialogIsIn);
  expect(named("Bina Dasgupta")).toBe(second);
});

test("a form whose changes were thrown away does not ask again on its way out", async () => {
  await openPage();
  await open("traveller", { fullName: "Avery Rao" });
  const [dialog] = dialogs();
  await retype(dialog, "Avery Rao", "Avery Roy");
  const mayLeave = () => {
    let left = false;
    modules.leavePageFor("/portal/visas", () => {
      left = true;
    });
    return left;
  };
  await press(dialog, "Cancel");
  await until(questionIsIn);
  const question = document.querySelector('[role="alertdialog"]');
  const asked = question.textContent;

  const finishExit = holdExits();
  await press(question, "Discard changes");
  await until(() => dialog.hasAttribute("data-ending-style"));
  expect(model.modal.modal).toBeNull();
  expect(question.textContent).toBe(asked);
  expect(named("Avery Roy")).toBe(dialog);
  expect(mayLeave()).toBe(true);
  await finishExit();
  await until(dialogIsGone);
});

test("the next traveller's passport form starts without the last one's typed details or messages", async () => {
  const { PassportUpload } = modules;
  const upload = (traveller) => (
    <PassportUpload
      encryptAndStorePassport={nothing}
      generateUploadUrl={nothing}
      onClose={nothing}
      traveller={traveller}
    />
  );
  const show = await openPage(upload(SCAN));
  await until(dialogIsIn);
  const [first] = dialogs();
  await act(async () => typeInto(dom, first.querySelector("#passport-number"), "Z1234567"));
  await press(first, "Encrypt & Upload");
  await until(() => first.querySelector('[role="alert"]'));

  const finishExit = holdExits();
  await show(upload(null));
  await until(() => first.hasAttribute("data-ending-style"));
  expect(first.textContent).toContain("Mira Shah");
  expect(first.querySelector("#passport-number").value).toBe("Z1234567");

  await show(upload({ fullName: "Ravi Kumar", id: "traveller-2" }));
  await until(() => dialogs().length === 2);
  const second = dialogs().find((dialog) => dialog !== first);
  expect(second.textContent).toContain("Ravi Kumar");
  expect(second.querySelector("#passport-number").value).toBe("");
  expect(second.querySelector('[role="alert"]')).toBeNull();
  await finishExit();
  await until(() => !first.isConnected);
  expect(dialogs()).toHaveLength(1);
  expect(dialogs()[0]).toBe(second);
});

test("an import and the report in front of it leave together, each with its contents", async () => {
  const { ImportModalShell, ImportReconciliationModal } = modules;
  const importOf = (isOpen) => (
    <ImportModalShell
      actions={null}
      close={nothing}
      inFront={
        <ImportReconciliationModal
          jobCode={isOpen ? "JC-001" : undefined}
          onClose={nothing}
          open={isOpen}
          rows={[]}
        />
      }
      open={isOpen}
      title="Import Passengers"
    >
      {isOpen ? "Three rows" : null}
    </ImportModalShell>
  );
  const show = await openPage(importOf(true));
  await until(() => dialogs().length === 2);
  const before = dialogs().map(looksOf);
  expect(before.map(({ text }) => text).join()).toContain("JC-001");

  const finishExit = holdExits();
  await show(importOf(false));
  await until(() => dialogs().every((dialog) => dialog.hasAttribute("data-ending-style")));
  expect(dialogs().map((dialog) => dialog.hasAttribute("data-ending-style"))).toEqual([true, true]);
  expect(dialogs().map(looksOf)).toEqual(before);
  await finishExit();
  await until(dialogIsGone);
});
