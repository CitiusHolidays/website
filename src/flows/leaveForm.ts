import type { Company } from "@convex/everyFunction/company.fixture";
import type { ConvexReactClient } from "convex/react";
import { pushThing } from "@/components/portal/operations/operationsAddress";
import { changePeopleView } from "@/components/portal/operations/people/peopleState";
import {
  appears,
  chooseFrom,
  deadChoices,
  holdWrites,
  isOff,
  nameOf,
  openAppPage,
  press,
  says,
  tickBox,
  typeEverywhere,
} from "./flowAppPage";
import type { FlowConnections } from "./flowBackend";
import type { StaffForm } from "./staffForm";
import { onceStill, pause } from "./stillness";

/**
 * Goes away from a form that holds something unsaved, in every way a person can, and says where words
 * were lost, where nobody was asked and where the focus went.
 */
export interface LeftForm extends Omit<StaffForm, "readBack" | "save" | "stored"> {
  /** One list empties another here, so only what `choose` says is chosen. */
  choicesStay?: boolean;
  /** What somebody else chooses in those lists, when two have the form open. */
  chooseOtherwise?: Record<string, string>;
  /** What to choose in quick search once it is open. */
  find?: string;
  /** What to press after a colleague's save was told, before the form saves again. */
  goOn?: string;
  /** Words that stay as they were typed while the tab is open, so that only closing it asks: why. */
  kept?: string;
  /** What somebody else types in the fields that `typed` names, when two have the form open. */
  otherwise?: Record<string, string>;
  /** The button that saves, when the walk can also leave while that runs. */
  save?: string;
  /** Makes the server another one before the page opens. */
  server?: (client: ConvexReactClient) => void;
  /** The lines of a workbook that is chosen and not uploaded yet: as good as typed. */
  sheet?: readonly (readonly string[])[];
  /** What stands for typed words in a form without a field to type in: pressed by name. */
  tick?: readonly string[];
  /** Somebody to tick in the table of people before the panel can open. */
  tickFirst?: string;
}

/** How long a question may take to show. What asks nothing is known by then. */
const QUESTION_MS = 700;
/** A panel that holds still while it saves asks nothing. */
const HELD_MS = 250;
export const question = () => document.querySelector<HTMLElement>('[role="alertdialog"]');
export const answerButton = (which: "cancel" | "submit") =>
  question()?.querySelector<HTMLElement>(`[data-testid="portal-confirm-${which}"]`) ?? undefined;
const dialogs = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')];

/** What is searched for is no work, and can hide what is there to choose. */
export const TYPED = 'input:not([type="search"], [aria-label^="Find"]), textarea';
const HELD = "input, textarea, select, [role='combobox'], [role='checkbox'], [role='radio']";
/** What every field of the panel holds. The browser's own copy of a list is left out: it has no name. */
const SHEET = "made-up.xlsx";
export const heldIn = (panel: Element) =>
  `${panel.textContent?.includes(SHEET)}\n${[...panel.querySelectorAll<HTMLElement>(HELD)]
    .filter((field) => !field.matches('[type="search"], [type="file"]'))
    .map((field) => {
      const value = "value" in field ? String(field.value) : nameOf(field);
      const isOn = "checked" in field ? String(field.checked) : field.getAttribute("aria-checked");
      return `${value}/${isOn ?? ""}`;
    })
    .join("\n")}`;

const shownAt = () => `${window.location.pathname}${window.location.search}`;
const where = () => {
  const { activeElement } = document;
  return activeElement instanceof HTMLElement
    ? `${activeElement.tagName.toLowerCase()} "${nameOf(activeElement).slice(0, 60) || activeElement.getAttribute("placeholder") || ""}"`
    : "nothing";
};

/** A link of the page's own menu that leads somewhere else. */
const wayElsewhere = () =>
  [...document.querySelectorAll<HTMLAnchorElement>('nav a[href^="/portal/"]')].find(
    (link) =>
      new URL(link.href).pathname !== window.location.pathname && !link.closest('[role="dialog"]')
  );

/** The browser asks by itself when the page says that something would be lost. */
function tabWouldAsk() {
  const closing = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(closing);
  return closing.defaultPrevented;
}

const WAYS = {
  "a link on the page": () => wayElsewhere()?.click(),
  "a press outside": (panel: HTMLElement) => {
    const scrim = [...document.querySelectorAll<HTMLElement>(".portal-record-scrim")].at(-1);
    // A record beside its list has no scrim. The list stays in use there, and a press in it leaves nothing.
    const outside = scrim ?? document.querySelector<HTMLElement>("main") ?? document.body;
    if (!panel.contains(outside)) {
      for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
        outside.dispatchEvent(
          new (type.startsWith("pointer") ? PointerEvent : MouseEvent)(type, {
            bubbles: true,
            button: 0,
            cancelable: true,
            detail: 1,
          })
        );
      }
    }
  },
  Escape: () => {
    (document.activeElement ?? document.body).dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Escape" })
    );
  },
  "the browser's Back": () => window.history.back(),
} satisfies Record<string, (panel: HTMLElement) => void>;
type Way = keyof typeof WAYS;
const EVERY_WAY: readonly Way[] = [
  "a link on the page",
  "a press outside",
  "Escape",
  "the browser's Back",
];
/** A form that stands on a page of its own goes with that page only. */
const OFF_THE_PAGE: readonly Way[] = ["a link on the page", "the browser's Back"];

async function isAsked(within = QUESTION_MS) {
  const found = await appears(
    "The question",
    () => question() ?? undefined,
    performance.now() + within
  ).catch(() => null);
  return found !== null;
}
const questionGone = () => appears("The question going", () => (question() ? undefined : true));

/** The panel in front, or the page where the form stands on it. */
export const placeOfForm = () =>
  dialogs().at(-1) ?? document.querySelector<HTMLElement>("main") ?? document.body;

async function chooseSheet(lines: readonly (readonly string[])[]) {
  const { default: ExcelJS } = await import("exceljs");
  const book = new ExcelJS.Workbook();
  book.addWorksheet("Sheet 1").addRows(lines.map((line) => [...line]));
  const file = new File([await book.xlsx.writeBuffer()], SHEET);
  const field = await appears(
    "The button for a sheet",
    () => placeOfForm().querySelector<HTMLInputElement>('input[type="file"]') ?? undefined
  );
  Object.defineProperty(field, "files", { configurable: true, value: [file] });
  field.dispatchEvent(new Event("change", { bubbles: true }));
  await appears("The sheet", () => placeOfForm().textContent?.includes(SHEET) || undefined);
  await onceStill(
    () => true,
    () => [nameOf(placeOfForm())]
  );
}

/** Every field of the form gets other words, or another choice. */
export async function workIn(form: LeftForm, isOther = false) {
  await appears("The form", () => placeOfForm().querySelector(HELD) ?? undefined);
  const before = heldIn(placeOfForm());
  if (form.sheet) {
    await chooseSheet(form.sheet);
    return;
  }
  if (!form.choicesStay) {
    await deadChoices(isOther);
  }
  const typed = isOther ? { ...form.typed, ...form.otherwise } : { ...form.typed };
  typeEverywhere(typed, placeOfForm(), {
    fields: TYPED,
    isOther,
  });
  for (const [label, option] of Object.entries(
    (isOther && form.chooseOtherwise) || form.choose || {}
  )) {
    // biome-ignore lint/performance/noAwaitInLoops: one choice can bring the next list
    await chooseFrom(label, option);
  }
  for (const name of form.tick ?? []) {
    // biome-ignore lint/performance/noAwaitInLoops: one box after another
    const box = await appears(`The box ${name}`, () =>
      [
        ...placeOfForm().querySelectorAll<HTMLElement>(
          '[role="checkbox"], [role="radio"], input[type="checkbox"], input[type="radio"]'
        ),
      ].find((each) => says(each.closest("label, li") ?? each, name) && !isOff(each))
    );
    tickBox(box);
  }
  await appears("Something typed", () => (heldIn(placeOfForm()) === before ? undefined : true));
}

export type OpenCompany = Company;

async function findInQuickSearch(words: string) {
  const field = await appears(
    "Quick search",
    () => document.querySelector<HTMLInputElement>('[role="dialog"] input') ?? undefined
  );
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set?.call(field, words);
  field.dispatchEvent(new Event("input", { bubbles: true }));
  const found = await appears(words, () =>
    [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((each) => says(each, words))
  );
  found.click();
  await appears("Quick search closing", () => (field.isConnected ? undefined : true));
}

/** Where everybody here came from. */
const FROM = "/portal/activity";

/** Opens the form from a control that has the focus, as a person does, and gives that control back. */
export async function openForm(
  company: OpenCompany,
  form: LeftForm,
  connections?: FlowConnections
) {
  const address = new URL(form.address, window.location.origin);
  const thing = address.searchParams.get("thing");
  const isLinked = thing !== null || address.searchParams.has("open");
  // The page comes first, so that Back has somewhere to go and something had the focus.
  for (const name of ["thing", "open", "id", "view"]) {
    address.searchParams.delete(isLinked ? name : "");
  }
  await form.first?.(company);
  const page = await openAppPage(
    company,
    {
      ...form,
      address: `${address.pathname}${address.search}`,
      behind: FROM,
    },
    connections
  );
  const look = () => [nameOf(document.body)];
  await onceStill(page.backend.idle, look);
  if (form.tickFirst) {
    changePeopleView("people", { chosen: new Set([form.tickFirst]) });
    await onceStill(page.backend.idle, look);
  }
  const pressedOn: HTMLElement[] = [];
  const showThing = async () => {
    if (thing) {
      pushThing(thing);
    } else {
      window.history.pushState(null, "", form.address);
    }
    await onceStill(page.backend.idle, look);
  };
  if (isLinked) {
    const opener = await appears("A control on the page", () =>
      [...document.querySelectorAll<HTMLElement>("main :is(a, button)")].find((one) => !isOff(one))
    );
    opener.focus();
    pressedOn.push(...(thing ? [opener] : []));
    await showThing();
  }
  const pressThrough = async () => {
    for (const name of form.press) {
      // biome-ignore lint/performance/noAwaitInLoops: one press opens what holds the next
      const pressed = await page.button(name);
      pressedOn.push(pressed);
      pressed.focus();
      press(pressed);
      await onceStill(page.backend.idle, look);
    }
  };
  await pressThrough();
  if (form.find) {
    await findInQuickSearch(form.find);
  }
  await onceStill(page.backend.idle, look);
  /** The same form once more on the same page, as somebody does who left it too soon. */
  const openAgain = async () => {
    if (isLinked) {
      await showThing();
    }
    await pressThrough();
  };
  return { openAgain, page, pressedOn };
}

/** One form, left in every way: what went wrong, line by line. */
export async function leaveEveryWay(company: OpenCompany, form: LeftForm) {
  const faults: string[] = [];
  const isPanel = () => dialogs().length > 0;
  /** What the person pressed last of all that is still there: a menu goes, and its button stays. */
  const lastPressed = (pressedOn: readonly HTMLElement[]) =>
    [...pressedOn].reverse().find((one) => one.isConnected && !isOff(one));

  /** Goes one way, and looks that the words are there afterwards. Says whether it was asked. */
  const tryWay = async (way: Way, when: string, mayHold: boolean) => {
    const panel = placeOfForm();
    const before = heldIn(panel);
    const address = shownAt();
    WAYS[way](panel);
    const asked = await isAsked(mayHold ? HELD_MS : QUESTION_MS);
    if (asked) {
      answerButton("cancel")?.click();
      await questionGone();
      await pause(30);
    } else if (
      !(mayHold || (way === "a press outside" && !document.querySelector(".portal-record-scrim")))
    ) {
      faults.push(`${way}, ${when}: nobody was asked`);
    }
    const isThere = panel.isConnected && heldIn(panel) === before;
    if (!isThere) {
      faults.push(`${way}, ${when}: the words are gone${asked ? " after Keep" : ""}`);
    }
    if (shownAt() !== address) {
      faults.push(`${way}, ${when}: the address went to ${shownAt()}`);
    }
    return asked;
  };
  /** Leaves for good, by Escape, and looks where the focus is. */
  const leave = async (pressedOn: readonly HTMLElement[], when: string) => {
    // An edit inside a record goes, and the record stays.
    const field = placeOfForm().querySelector(HELD);
    WAYS.Escape();
    if (!(await isAsked())) {
      faults.push(`Escape, ${when}: nobody was asked before leaving`);
      return;
    }
    answerButton("submit")?.click();
    await questionGone();
    await appears("The panel going", () => (field?.isConnected ? undefined : true)).catch(() =>
      faults.push(`Leave, ${when}: the panel stays`)
    );
    const isBack = () => {
      const opener = lastPressed(pressedOn);
      return opener
        ? document.activeElement === opener
        : document.activeElement !== document.body &&
            !document.activeElement?.matches('input[type="search"]');
    };
    await appears("The focus", () => isBack() || undefined, performance.now() + QUESTION_MS).catch(
      () => {
        const opener = lastPressed(pressedOn);
        faults.push(
          `Leave, ${when}: the focus is on ${where()}${opener ? ` and not on "${nameOf(opener)}"` : ""}`
        );
      }
    );
  };

  const first = await openForm(company, form);
  const ways = isPanel() ? EVERY_WAY : OFF_THE_PAGE;
  try {
    await workIn(form);
    if (!tabWouldAsk()) {
      faults.push("closing the tab: nobody is asked");
    }
    if (form.kept) {
      const typed = heldIn(placeOfForm());
      first.page.close();
      const again = await openForm(company, form);
      const now = heldIn(placeOfForm());
      again.page.close();
      return now === typed ? faults : [...faults, "opened again: the words are gone"];
    }
    for (const way of ways) {
      // biome-ignore lint/performance/noAwaitInLoops: one way after another
      await tryWay(way, "nothing saved", false);
    }
    if (isPanel()) {
      await leave(first.pressedOn, "nothing saved");
    }
  } finally {
    first.page.close();
  }
  if (!form.save) {
    return faults;
  }
  const second = await openForm(company, form);
  const writes = holdWrites(second.page.backend);
  // A payment link goes through the site and not straight to the backend.
  const { fetch } = globalThis;
  const answer = Promise.withResolvers<Response>();
  answer.promise.catch(() => undefined);
  let sent = 0;
  globalThis.fetch = Object.assign(
    () => {
      sent += 1;
      return answer.promise;
    },
    { preconnect: fetch.preconnect }
  );
  try {
    await workIn(form);
    const button = await second.page.button(form.save);
    button.focus();
    button.click();
    await appears("The saving", () => writes.asked() + sent > 0 || undefined);
    await pause(30);
    const asks = new Set<Way>();
    for (const way of ways) {
      // biome-ignore lint/performance/noAwaitInLoops: one way after another
      if (await tryWay(way, "while it saves", true)) {
        asks.add(way);
      }
    }
    if (asks.has("Escape")) {
      // A browser takes the focus off a button that is switched off. This one leaves it there.
      if (document.activeElement instanceof HTMLElement && isOff(document.activeElement)) {
        document.activeElement.blur();
      }
      await leave(second.pressedOn, "while it saves");
      writes.holdNoMore();
      await second.openAgain();
      await workIn(form, true);
      const typed = heldIn(placeOfForm());
      writes.letGo();
      await onceStill(second.page.backend.idle, () => [heldIn(placeOfForm())]);
      if (heldIn(placeOfForm()) !== typed) {
        faults.push("opened again after Leave, and the first save is answered: the words are gone");
      }
    }
  } finally {
    answer.reject(new Error("The flow has no network"));
    globalThis.fetch = fetch;
    // Nothing was stored, so the next panel finds the company as it was.
    writes.refuse(new Error("The walk saves nothing"));
    await second.page.backend.whenIdle();
    second.page.close();
  }
  return faults;
}
