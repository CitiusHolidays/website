import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";
import { act, useState } from "react";
import { flushSync } from "react-dom";
import { aMoment, dialogIsIn, until } from "./portalTestWaits";

let ControlledDialog;
let createRoot;
let EntityModal;
let Input;
let PortalForm;
let InboundLeadTriage;
let PortalConfirmProvider;
let getEntityModalTitle;

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/portal/queries",
});
const PORTAL_DIR = import.meta.dir;
const SOURCE_FILE = /\.(js|jsx|ts|tsx)$/;
const ATTENTION = /^(\d+) fields? needs? attention/;
const OWN_FORM = /<form[\s>]|reportValidity|setCustomValidity/;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  for (const name of [
    "Element",
    "Event",
    "HTMLElement",
    "HTMLInputElement",
    "HTMLTextAreaElement",
    "MutationObserver",
    "Node",
    "getComputedStyle",
  ]) {
    globalThis[name] = dom.window[name];
  }
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = (frame) => clearTimeout(frame);
  dom.window.requestAnimationFrame = globalThis.requestAnimationFrame;
  dom.window.cancelAnimationFrame = globalThis.cancelAnimationFrame;
  dom.window.HTMLElement.prototype.scrollIntoView = () => undefined;
  const matchMedia = (query) => ({
    addEventListener: () => undefined,
    addListener: () => undefined,
    matches: false,
    media: String(query),
    removeEventListener: () => undefined,
    removeListener: () => undefined,
  });
  globalThis.matchMedia = matchMedia;
  dom.window.matchMedia = matchMedia;
  mock.module("convex/react", () => ({
    useAction: () => nothing,
    useConvex: () => ({}),
    useMutation: () => () => command(),
    usePaginatedQuery: () => ({ loadMore: nothing, results: [], status: "Exhausted" }),
    useQueries: () => ({}),
    useQuery: () => undefined,
  }));
  ({ createRoot } = await import("react-dom/client"));
  ({ EntityModal } = await import("./EntityModal"));
  ({ getEntityModalTitle } = await import("./entityModal/entityModalTitles"));
  ({ InboundLeadTriage } = await import("./workspace/inboundLeads/InboundLeadTriage"));
  ({ PortalConfirmProvider } = await import("./PortalConfirmDialog"));
  ({ PortalForm } = await import("./PortalForm"));
  ({ Input } = await import("./PortalModalForm"));
  ({ ControlledDialog } = await import("@/components/ui/application-dialog"));
});

afterAll(() => dom.window.close());

const nothing = () => undefined;
/** What a form that calls the server itself runs. */
let command = nothing;
const allowed = () => true;
const NO_FILES = [];

/** Every staff dialog that saves, opened blank. A second entry opens the parts a choice adds. */
const STAFF_DIALOGS = [
  ["addJobCardCollaborator", {}],
  ["addProposalCollaborator", {}],
  ["approvalDecide", { approvalStatus: "Rejected" }],
  ["assignContracting", {}],
  ["assignContractingOwner", {}],
  ["assignJobCardCreator", {}],
  ["assignOperationsOwner", {}],
  ["assignQueryTeams", {}],
  ["assignQueryTicketing", {}],
  ["assignTicketingOwner", {}],
  ["expense", {}],
  ["expense", { expenseType: "jobCard" }],
  ["expenseReject", {}],
  ["invoice", {}],
  ["jobCard", {}],
  ["leave_create", {}],
  ["pnr", {}],
  ["proposal", {}],
  ["query", {}],
  ["query", { travelInBatches: "Yes" }],
  ["queryStatus", { contractingLandCost: "-1", contractingStatus: "Sent to Sales" }],
  ["removeJobCardCollaborator", {}],
  ["removeProposalCollaborator", {}],
  ["salesDecision", { salesDecision: "Order Lost" }],
  ["salesDecision", { lostReason: "Other", salesDecision: "Order Lost" }],
  ["salesDecision", { salesDecision: "Order Confirmed" }],
  ["seat", {}],
  ["staff", {}],
  ["ticket", {}],
  ["travelBatch", {}],
  ["traveller", {}],
  ["traveller", { marketingConsent: "granted" }],
];
const VIEW_ONLY_DIALOGS = ["proposalAttachments", "proposalFinalizedPdf", "queryAttachments"];

function StaffDialog({ initial, modal, onSubmit }) {
  const [form, setForm] = useState(initial);
  const patchForm = (patch) => setForm((current) => ({ ...current, ...patch }));
  return (
    <EntityModal
      access={{ roles: ["Admin"], staffId: "staff_1" }}
      close={nothing}
      error=""
      form={form}
      has={allowed}
      isSaving={false}
      modal={modal}
      patchForm={patchForm}
      pendingExpenseProofFiles={NO_FILES}
      pendingProposalFiles={NO_FILES}
      pendingQueryFiles={NO_FILES}
      queries={[{ clientName: "Rao", id: "query_1", paxCount: 2, queryCode: "Q-1" }]}
      submit={onSubmit}
      updateForm={(field, value) => patchForm({ [field]: value })}
    />
  );
}

async function mount(element) {
  const container = document.createElement("div");
  // The button a person pressed. Without one a dialog first waits a quarter of a second for it.
  const opener = document.createElement("button");
  document.body.append(opener, container);
  opener.focus();
  const root = createRoot(container);
  await act(async () => root.render(<PortalConfirmProvider>{element}</PortalConfirmProvider>));
  // A dialog arrives a moment after its first render, and then takes the focus.
  await until(() =>
    document.querySelector('[role="dialog"]') ? dialogIsIn() : container.querySelector("form")
  );
  return async () => {
    await act(async () => root.unmount());
    container.remove();
    opener.remove();
  };
}

/** The field a person sees: a list keeps its value in a hidden input after its button. */
function seen(control) {
  return control.getAttribute("aria-hidden") === "true"
    ? control.parentElement.querySelector('[role="combobox"]')
    : control;
}

const controls = (form) => [...form.querySelectorAll("input, select, textarea")];
/** Fields the browser itself would stop at, which is what "required today" means. */
const wrongFields = (form) =>
  controls(form)
    .filter((control) => control.willValidate && !control.validity.valid)
    .map(seen);
const markedFields = (form) =>
  [...form.querySelectorAll("label")]
    .filter((label) => label.textContent.endsWith(" required"))
    .map((label) => document.getElementById(label.htmlFor))
    .filter(
      (field) => field && !(field.value || field.disabled) && field.matches("input, textarea")
    );

function messageOf(field) {
  return (field.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => document.getElementById(id))
    .filter((line) => line?.className.includes("text-portal-danger"))
    .map((line) => line.textContent)
    .join(" ");
}

/** What is wrong with how `form` answers a save it cannot do. An empty list is right. */
async function faultsOnSave(name, form, sent) {
  const faults = [];
  const expected = new Set([...wrongFields(form), ...markedFields(form)]);
  await act(async () => form.querySelector('[type="submit"]').click());
  const flaggedNow = () =>
    [
      ...form.querySelectorAll(
        '[aria-invalid="true"]:not([aria-hidden="true"]), fieldset[data-field-key], [role="group"][data-field-key]'
      ),
    ].filter((field) => field.matches('[aria-invalid="true"]') || messageOf(field));
  const answered = () =>
    sent.count > 0 ||
    form.querySelector(".portal-form-alert") ||
    (flaggedNow().length > 0 && form.querySelector('[role="alert"]')?.textContent);
  await until(() => answered() && !document.activeElement.matches('[type="submit"]'));
  const flagged = flaggedNow();
  const loose = form.querySelector(".portal-form-alert");
  if (flagged.length > 0 && loose) {
    faults.push(`${name}: "${loose.textContent}" is not under its field`);
  }
  if (sent.count === 0 && !(flagged.length > 0 || loose)) {
    faults.push(`${name}: not sent, and nothing on screen says why`);
  }
  if (!form.noValidate) {
    faults.push(`${name}: the browser shows its own bubble`);
  }
  if (expected.size > 0 && sent.count > 0) {
    faults.push(`${name}: sent with ${expected.size} fields unfilled`);
  }
  for (const field of new Set([...expected, ...flagged])) {
    if (!messageOf(field)) {
      faults.push(`${name}: no message under "${field.dataset.fieldLabel ?? field.id}"`);
    }
  }
  if (flagged.length > 0) {
    if (!flagged[0].contains(document.activeElement)) {
      faults.push(`${name}: focus is not on the first field`);
    }
    if (!form.querySelector('[role="alert"]')?.textContent) {
      faults.push(`${name}: nothing is announced`);
    }
  }
  return { faults, flagged };
}

/** Each value in turn, typed fast: what an edit asks for is drawn, what may wait still waits. */
async function typeInto(field, ...values) {
  const { prototype } = field.matches("textarea")
    ? dom.window.HTMLTextAreaElement
    : dom.window.HTMLInputElement;
  act(() => {
    for (const value of values) {
      Object.getOwnPropertyDescriptor(prototype, "value").set.call(field, value);
      field.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
      flushSync(nothing);
    }
  });
  await until(() => messageOf(field) === "");
}

const blankLead = { _id: "lead_1", clientName: "", paxCount: 1, status: "pending" };

const OTHER_FORMS = [
  [
    "inbound lead",
    (onSubmit) => {
      command = () => onSubmit(new dom.window.Event("submit"));
      return <InboundLeadTriage lead={blankLead} onDone={nothing} />;
    },
  ],
];

/** Mounts one form after another; they share the page's focus, so they cannot run side by side. */
function eachInTurn(entries, visit) {
  return entries.reduce((before, entry) => before.then(() => visit(entry)), Promise.resolve());
}

/** Draws what waits once the form has heard an edit, as a browser does before React hears it. */
const drawAfterForm = (page) => page?.addEventListener("input", () => flushSync(nothing));

/** Its rule reads the page's own text, so the message goes a moment after the letter. */
function PageForm() {
  const [text, setText] = useState("");
  return (
    <div ref={drawAfterForm}>
      <PortalForm onSubmit={nothing} problems={() => ({ name: text ? "" : "Enter a name." })}>
        <Input fieldKey="name" label="Name" onChange={setText} value={text} />
        <button type="submit">Save</button>
      </PortalForm>
    </div>
  );
}

function OwnTextField() {
  const [text, setText] = useState("");
  return <Input label="Name" onChange={setText} required value={text} />;
}

function OptionalDate() {
  const [day, setDay] = useState("");
  return <Input label="Travel start" onChange={setDay} type="date" value={day} />;
}

const dialogForm = (props) => <PortalForm {...props} onSubmit={nothing} />;
function DialogForm() {
  return (
    <ControlledDialog onOpenChange={nothing} open popupRender={dialogForm} triggerless>
      <OwnTextField />
      <button type="submit">Save</button>
    </ControlledDialog>
  );
}

describe("Typing after a save that was stopped", () => {
  const stopped = async (element) => {
    const unmount = await mount(element);
    const form = document.querySelector("form");
    await act(async () => form.querySelector('[type="submit"]').click());
    const field = form.querySelector("input");
    await until(() => messageOf(field));
    expect(messageOf(field)).not.toBe("");
    return { field, unmount };
  };

  test("keeps the letter typed as the message goes", async () => {
    const { field, unmount } = await stopped(<PageForm />);
    await typeInto(field, "A", "As");
    expect(messageOf(field)).toBe("");
    expect(field.value).toBe("As");
    await unmount();
  });

  test("clears it in a dialog too, for a field that keeps its text to itself", async () => {
    const { field, unmount } = await stopped(<DialogForm />);
    expect(field.closest('[role="dialog"]')).not.toBeNull();
    await typeInto(field, "A");
    expect(messageOf(field)).toBe("");
    expect(field.value).toBe("A");
    await unmount();
  });
});

/** Types a day that does not exist, and leaves the field as a person does. */
function typeWrongDate(field, leave = () => undefined) {
  const { set } = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value");
  act(() => {
    set.call(field, "31/02/2027");
    field.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
  act(() => {
    leave();
    field.dispatchEvent(new dom.window.FocusEvent("focusout", { bubbles: true }));
  });
}

describe("A date that cannot be read", () => {
  const dates = (form) => [...form.querySelectorAll('[data-field-type="date"]:not(:disabled)')];
  const save = (form) => act(async () => form.querySelector('[type="submit"]').click());

  test("stops the save, also where the date is optional, until it is right or gone", async () => {
    let sent = 0;
    const onSubmit = (event) => {
      event.preventDefault();
      sent += 1;
    };
    const unmount = await mount(
      <PortalForm onSubmit={onSubmit}>
        <OptionalDate />
        <button type="submit">Save</button>
      </PortalForm>
    );
    const form = document.querySelector("form");
    const [date] = dates(form);
    typeWrongDate(date);
    await save(form);
    await until(() => sent > 0 || document.activeElement === date);
    expect(sent).toBe(0);
    expect(document.activeElement).toBe(date);
    expect(date.value).toBe("31/02/2027");
    expect(messageOf(date)).toBe("Enter a real date as DD/MM/YYYY.");
    await typeInto(date, "");
    await save(form);
    expect(sent).toBe(1);
    await unmount();
  });

  test("says so only after the press that left the field, so that nothing moves under it", async () => {
    const unmount = await mount(
      <PortalForm onSubmit={nothing}>
        <OptionalDate />
        <button type="submit">Save</button>
      </PortalForm>
    );
    const form = document.querySelector("form");
    const [date] = dates(form);
    const mouse = (type) =>
      form
        .querySelector('[type="submit"]')
        .dispatchEvent(new dom.window.MouseEvent(type, { bubbles: true }));
    typeWrongDate(date, () => mouse("mousedown"));
    await aMoment();
    expect(messageOf(date)).toBe("");
    // A press that slides off the button saves nothing, and the date still says what is wrong.
    act(() => mouse("mouseup"));
    await until(() => messageOf(date));
    expect(messageOf(date)).toBe("Enter a real date as DD/MM/YYYY.");
    // The next press finds the line there and leaves it there.
    act(() => mouse("mousedown"));
    act(() => date.dispatchEvent(new dom.window.FocusEvent("focusout", { bubbles: true })));
    expect(messageOf(date)).toBe("Enter a real date as DD/MM/YYYY.");
    await unmount();
  });

  test("stops a save that comes while the press still holds its message back", async () => {
    let sent = 0;
    const unmount = await mount(
      <PortalForm
        onSubmit={(event) => {
          event.preventDefault();
          sent += 1;
        }}
      >
        <OptionalDate />
        <button type="submit">Save</button>
      </PortalForm>
    );
    const form = document.querySelector("form");
    const [date] = dates(form);
    typeWrongDate(date, () =>
      form.dispatchEvent(new dom.window.MouseEvent("mousedown", { bubbles: true }))
    );
    await save(form);
    expect(sent).toBe(0);
    expect(messageOf(date)).toBe("Enter a real date as DD/MM/YYYY.");
    await unmount();
  });

  test("is counted and named under its field in every staff form", async () => {
    const faults = [];
    let tried = 0;
    let sent = 0;
    const countSent = (event) => {
      event.preventDefault();
      sent += 1;
    };
    const forms = [
      ...STAFF_DIALOGS.map(([modal, initial]) => [
        modal,
        (onSubmit) => <StaffDialog initial={initial} modal={modal} onSubmit={onSubmit} />,
      ]),
      ...OTHER_FORMS,
    ];
    await eachInTurn(forms, async ([name, render]) => {
      const unmount = await mount(render(countSent));
      const form = document.querySelector("form");
      const fields = dates(form);
      if (fields.length === 0) {
        await unmount();
        return;
      }
      for (const field of fields) {
        typeWrongDate(field);
      }
      const empty = new Set([...wrongFields(form), ...markedFields(form)]);
      const said = () =>
        [...form.querySelectorAll('[role="alert"]')]
          .map((line) => Number(line.textContent.match(ATTENTION)?.[1] ?? 0))
          .find(Boolean) ?? 0;
      await save(form);
      await until(() => sent > 0 || said() || form.querySelector(".portal-form-alert"));
      if (sent > 0 || said() < empty.size + fields.length) {
        faults.push(`${name}: sent ${sent}, ${said()} fields counted`);
      }
      sent = 0;
      for (const field of fields) {
        tried += 1;
        if (messageOf(field) !== "Enter a real date as DD/MM/YYYY.") {
          faults.push(`${name}: "${field.dataset.fieldLabel}" says "${messageOf(field)}"`);
        }
      }
      await unmount();
    });
    expect(faults).toEqual([]);
    expect(tried).toBeGreaterThan(15);
  }, 60_000);
});

describe("Every staff form says what each field needs", () => {
  test("on a save it cannot do: all messages at once, focus on the first, read out", async () => {
    const faults = [];
    let messages = 0;
    const forms = [
      ...STAFF_DIALOGS.map(([modal, initial]) => [
        `${modal} ${JSON.stringify(initial)}`,
        (onSubmit) => <StaffDialog initial={initial} modal={modal} onSubmit={onSubmit} />,
      ]),
      ...OTHER_FORMS,
    ];
    await eachInTurn(forms, async ([name, render]) => {
      const sent = { count: 0 };
      const onSubmit = (event) => {
        event.preventDefault();
        sent.count += 1;
      };
      const unmount = await mount(render(onSubmit));
      const result = await faultsOnSave(name, document.querySelector("form"), sent);
      faults.push(...result.faults);
      messages += result.flagged.length;
      await unmount();
    });
    expect(faults).toEqual([]);
    expect(messages).toBeGreaterThan(50);
  }, 60_000);

  test("clears a message when its field is right, and leaves the others", async () => {
    const unmount = await mount(<StaffDialog initial={{}} modal="traveller" onSubmit={nothing} />);
    const form = document.querySelector("form");
    const { flagged } = await faultsOnSave("traveller", form, { count: 0 });
    const typed = flagged.find((field) => field.matches('input:not([type="number"])'));
    await typeInto(typed, "Asha Rao");
    expect(messageOf(typed)).toBe("");
    for (const field of flagged.filter((other) => other !== typed)) {
      expect(messageOf(field)).not.toBe("");
    }
    await unmount();
  });

  test("covers every dialog that saves", () => {
    const covered = new Set([...STAFF_DIALOGS.map(([modal]) => modal), ...VIEW_ONLY_DIALOGS]);
    const source = readFileSync(`${PORTAL_DIR}/entityModal/entityModalTitles.js`, "utf8");
    const titles = source.slice(source.indexOf("return (\n    {"), source.indexOf("}[modal]"));
    const modals = [...titles.matchAll(/^ {6}(\w+):/gm)].map(([, modal]) => modal);
    expect(modals.length).toBeGreaterThan(25);
    expect(modals.filter((modal) => !covered.has(modal))).toEqual([]);
    expect(getEntityModalTitle("pnr", {}, allowed, {})).toBe("Add PNR");
  });

  test("goes through PortalForm, never the browser's own bubbles", () => {
    // RecordSection keeps its own noValidate form; the preview's page search has no rules.
    const own = [
      "PortalForm.tsx",
      "record/RecordSection.tsx",
      "document-preview/DocumentPreviewHost.tsx",
    ];
    const raw = readdirSync(PORTAL_DIR, { recursive: true })
      .map(String)
      .filter((file) => SOURCE_FILE.test(file) && !file.includes(".test."))
      .filter((file) => OWN_FORM.test(readFileSync(path.join(PORTAL_DIR, file), "utf8")));
    expect(raw.filter((file) => !own.includes(file))).toEqual([]);
  });
});

describe("What a save that failed says", () => {
  /** The same words each time. The other button stands for a colleague's save: nobody pressed Save. */
  function RefusedForm() {
    const [error, setError] = useState("");
    const save = async (event) => {
      event.preventDefault();
      setError("");
      await new Promise((resolve) => setTimeout(resolve, 5));
      setError("The server says no.");
    };
    return (
      <PortalForm onSubmit={save}>
        <OwnTextField />
        {error ? <p role="alert">{error}</p> : null}
        <button onClick={() => setError("Someone else saved.")} type="button">
          A colleague
        </button>
        <button type="submit">Save</button>
      </PortalForm>
    );
  }
  const alert = () => document.querySelector('form p[role="alert"]');

  test("comes into view with the focus, and again when it says the same", async () => {
    const shown = [];
    const before = dom.window.HTMLElement.prototype.scrollIntoView;
    dom.window.HTMLElement.prototype.scrollIntoView = function scrollIntoView() {
      shown.push(this.textContent);
    };
    const unmount = await mount(<RefusedForm />);
    await typeInto(document.querySelector("form input"), "A");
    const press = async () => {
      const button = document.querySelector('form [type="submit"]');
      button.focus();
      act(() => button.click());
      await aMoment();
      await until(() => document.activeElement === alert());
      return [shown.length, document.activeElement === alert()];
    };
    expect(await press()).toEqual([1, true]);
    expect(await press()).toEqual([2, true]);
    expect(new Set(shown)).toEqual(new Set(["The server says no."]));
    await unmount();
    dom.window.HTMLElement.prototype.scrollIntoView = before;
  });

  test("leaves the focus with whoever types, when it comes without a press or later", async () => {
    const unmount = await mount(<RefusedForm />);
    const field = document.querySelector("form input");
    field.focus();
    await typeInto(field, "A");
    act(() => document.querySelector('form [type="button"]').click());
    await aMoment();
    expect(document.activeElement).toBe(field);

    act(() => {
      document.querySelector('form [type="submit"]').click();
      field.focus();
      field.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
    await until(() => alert()?.textContent === "The server says no.");
    await aMoment();
    expect(document.activeElement).toBe(field);
    await unmount();
  });
});
