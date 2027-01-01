import type { Company } from "@convex/everyFunction/company.fixture";
import { plain, readEverything } from "@convex/everyFunction/ledger.fixture";
import { isRuntimeObject, isRuntimeString } from "@convex/lib/runtimeValues";
import { type FunctionReference, getFunctionName } from "convex/server";
import type { Value } from "convex/values";
import {
  type AppPage,
  appears,
  FIELDS,
  front,
  isOff,
  NO_CHOICE,
  nameOf,
  openAppPage,
  press,
  says,
  tickBox,
} from "./flowAppPage";
import { numberOf } from "./openFields";
import { BETWEEN_LOOKS_MS, onceStill, pause } from "./stillness";

export interface ChoiceForm {
  /** The page, after `/portal/`. */
  address: string;
  /** What to choose first, by the label of the list and a part of the option. */
  choose?: Record<string, string>;
  /** A list to leave alone: with another record the form starts anew. */
  leave?: string;
  page: AppPage["page"];
  params?: AppPage["params"];
  /** What to press to get to the form. */
  press?: readonly string[];
  /** The button that sends it. Some change their words with what is chosen. */
  save: RegExp | string;
  /** Boxes to tick, by a part of their label. */
  tick?: readonly string[];
  /** Words for a field that takes no others, by its label: for the first time and for the second. */
  typed?: Record<string, readonly [string, string]>;
  /** An Admin, unless it is somebody else's form. */
  who?: string;
}

const MADE_UP_ID = /[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/g;
/** An amount is typed as words, so that it can have commas. */
const AMOUNT = /^amount\b/i;
const EMAIL = /\bemail$/i;
const DAY_NAME = /\b(?:date|from|to)\b/i;
const FIRST_DAY = /\b(?:from|start|check-in)\b/i;
const SPACES = /\s+/g;
/** The browser's own calendar behind a day that is typed. */
const CALENDAR = "Open calendar picker";
const NOT_TYPED = new Set(["checkbox", "file", "hidden", "radio"]);
const INSIDE_A_LABEL = "button, input, select, textarea";
/** Of a list of people a few are enough: they all go the same way. */
const LONG_LIST = 12;
const OF_A_LONG_LIST = 2;
const SENT_WITHIN_MS = 150;
const REFUSED = "Noted, and not saved";
const NOT_SENT = "is not sent";

type Field = HTMLInputElement | HTMLTextAreaElement;
type Sent = readonly string[];

const isCalled = (name: string, wanted: RegExp | string) =>
  isRuntimeString(wanted) ? name === wanted : wanted.test(name);
/** A call the page makes takes a moment, as it does on a real backend. */
const soon = () => pause(BETWEEN_LOOKS_MS);
const QUIET_LOOKS = 4;

/** The form is drawn and has nothing left to do: it looks the same turn after turn. */
const quiet = () =>
  onceStill(
    () => true,
    () => {
      const form = front();
      const states = form.querySelectorAll(":disabled, [aria-expanded=true]").length;
      return [`${form.textContent} ${states}`];
    },
    { looks: QUIET_LOOKS }
  );
const oneLine = (text: string | null | undefined) => (text ?? "").replace(SPACES, " ").trim();
const all = <Found extends HTMLElement>(what: string) => [...front().querySelectorAll<Found>(what)];

/** The label's own words: a text area inside a label would add what was typed in it. */
function labelOf(field: HTMLElement & { labels?: NodeListOf<HTMLLabelElement> | null }) {
  const own = field.getAttribute("data-field-label") ?? field.getAttribute("aria-label");
  const copy = field.labels?.[0]?.cloneNode(true);
  if (own || !(copy instanceof HTMLElement)) {
    return own ?? "";
  }
  for (const inner of copy.querySelectorAll(INSIDE_A_LABEL)) {
    inner.remove();
  }
  return oneLine(copy.textContent?.replace("* required", ""));
}

/** What is typed in a field, and something else for the second time. */
function wordFor(field: Field & { step?: string }, label: string, isAgain: boolean) {
  const { dataset, step, type } = field;
  if (type === "number" || AMOUNT.test(label)) {
    // The stand-in browser finds that 5 is no multiple of 0.01.
    return step?.includes(".") ? step : String((isAgain ? 95 : 5) + numberOf(label, 90));
  }
  if (type === "email" || EMAIL.test(label)) {
    return isAgain ? "again@public.test" : "typed@public.test";
  }
  const day = (FIRST_DAY.test(label) ? 21 : 22) + (isAgain ? 3 : 0);
  if (type === "date") {
    return `2026-12-${day}`;
  }
  if (dataset.fieldType === "date" || DAY_NAME.test(label)) {
    return `${day}/12/2026`;
  }
  if (type === "tel") {
    return isAgain ? "+919800000078" : "+919800000077";
  }
  return `${isAgain ? "Again" : "Typed"} ${label}`;
}

/**
 * Types in every field of the form that is still empty, or in all of them once more. Each has to show
 * something afterwards: a person takes an empty field for lost words, even when they are still sent.
 */
async function typeInFields(own: ChoiceForm["typed"] = {}, isAgain = false) {
  const typed = new Set<string>();
  for (const field of all<Field>("form input, form textarea")) {
    const label = labelOf(field);
    const isEmpty = !field.value || (field.type === "number" && field.value === "0");
    const isClosed = field.disabled || field.readOnly || NOT_TYPED.has(field.type);
    if (label && label !== CALENDAR && !isClosed && (isEmpty || isAgain)) {
      const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set;
      const [first, second] = own[label] ?? [];
      set?.call(field, (isAgain ? second : first) ?? wordFor(field, label, isAgain));
      field.dispatchEvent(new Event("input", { bubbles: true }));
      field.dispatchEvent(new Event("change", { bubbles: true }));
      field.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
      typed.add(label);
    }
  }
  await quiet();
  const emptied = all<Field>("form input, form textarea")
    .filter((field) => !field.value && typed.has(labelOf(field)))
    .map(labelOf);
  if (emptied.length > 0) {
    throw new Error(`The form no longer shows what was typed in ${emptied.join(", ")}`);
  }
}

const lists = () => all('button[role="combobox"]').filter((list) => labelOf(list));
const listNames = () => lists().map(labelOf);
/** A list that can be opened now. */
const listNamed = (label: string) =>
  lists().find((list) => labelOf(list) === label && !isOff(list));
const chosenIn = (list: Element) => oneLine(list.textContent);
const hasWords = (list: Element, wanted: string) => chosenIn(list).includes(wanted);

/** Opens a list and gives the choices in it that can be taken. */
async function openList(list: HTMLElement) {
  press(list);
  const open = () => document.getElementById(list.getAttribute("aria-controls") ?? "");
  const first = () => open()?.querySelector('[role="option"]') ?? undefined;
  await appears(`The choices of ${labelOf(list)}`, first);
  const options = [...(open()?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])];
  return options.filter((each) => !(isOff(each) || NO_CHOICE.test(nameOf(each))));
}

const isSame = (one: string, other: string) => one.startsWith(other) || other.startsWith(one);

/** The one of this name, or else one with these words in it. */
const called = (choices: readonly HTMLElement[], wanted: string) =>
  choices.find((each) => nameOf(each) === wanted) ?? choices.find((each) => says(each, wanted));

/** Takes the option of this name, or one that has these words in it, or else the first. */
async function take(label: string, wanted?: string) {
  const options = await openList(await appears(`The list ${label}`, () => listNamed(label)));
  const option = wanted ? called(options, wanted) : options[0];
  if (!option) {
    // Nothing to choose from yet. Pressed again, the list closes.
    press(await appears(`The list ${label}`, () => listNamed(label)));
    await quiet();
    return;
  }
  const name = nameOf(option);
  press(option);
  await appears(`${name} in the list ${label}`, () => {
    const list = lists().find((each) => labelOf(each) === label);
    return !list || isSame(chosenIn(list), name) || undefined;
  });
  await quiet();
}

async function namesIn(label: string) {
  const list = listNamed(label);
  if (!list) {
    return [];
  }
  const names = (await openList(list)).map(nameOf);
  press(list);
  await quiet();
  const others = names.filter((name) => !isSame(chosenIn(list), name));
  return names.length > LONG_LIST ? others.slice(0, OF_A_LONG_LIST) : others;
}

const BOX = '[role="checkbox"]';

/** The first box of each group of tick boxes that can be pressed, with its place among all boxes. */
function firstBoxes() {
  const first = new Map<string, number>();
  for (const [index, box] of all(BOX).entries()) {
    const named = box.closest("fieldset[aria-labelledby]")?.getAttribute("aria-labelledby") ?? "";
    const group =
      oneLine(document.getElementById(named)?.textContent) || nameOf(box.closest("label") ?? box);
    if (!(isOff(box) || first.has(group))) {
      first.set(group, index);
    }
  }
  return first;
}

const tickNamed = (words: string) => {
  const box = all(BOX).find((each) => says(each.closest("label") ?? each, words));
  if (box) {
    tickBox(box);
  }
};

/** Chooses and types wherever the form still waits for something. */
async function fillIn(choose: Record<string, string> = {}, typed?: ChoiceForm["typed"]) {
  for (const [label, option] of Object.entries(choose)) {
    const list = listNamed(label);
    if (list && !hasWords(list, option)) {
      // biome-ignore lint/performance/noAwaitInLoops: one choice can bring the next list
      await take(label, option);
    }
  }
  for (const label of listNames()) {
    const list = listNamed(label);
    if (list && NO_CHOICE.test(chosenIn(list))) {
      // biome-ignore lint/performance/noAwaitInLoops: one list is open at a time
      await take(label);
    }
  }
  await typeInFields(typed);
}

/** One line for each thing that is sent. */
export function linesOf(value: Value, path = ""): string[] {
  return isRuntimeObject(value) && !Array.isArray(value)
    ? Object.entries(value).flatMap(([name, item]) =>
        item === undefined ? [] : linesOf(item, path ? `${path}.${name}` : name)
      )
    : [`  ${path} = ${JSON.stringify(value)}`];
}

function missingFrom(now: Sent, before: Sent) {
  const there = new Set(now);
  return before.filter((line) => !there.has(line));
}
const differences = (usual: Sent, now: Sent) => [
  ...missingFrom(now, usual).map((line) => `    not ${line.trim()}`),
  ...missingFrom(usual, now).map((line) => `    but ${line.trim()}`),
];

/**
 * What the form sends as it is first filled in, and what is different with each option of each list,
 * also of the lists that an option brings. The backend notes the call and refuses it, so the form
 * stays as it is for the next choice.
 */
export async function sentByChoice(company: Company, form: ChoiceForm) {
  const { labels } = await readEverything(company);
  const { address, page, save } = form;
  const { backend, click, close } = await openAppPage(company, {
    address: `/portal/${address}`,
    page,
    params: form.params,
    who: form.who ?? "Admin",
  });
  const { action, mutation } = backend.client;
  const { fetch } = globalThis;
  let sent: string[] = [];
  const note = async (
    reference: FunctionReference<"action" | "mutation">,
    args: Record<string, Value> = {}
  ) => {
    const name = getFunctionName(reference);
    // The page itself writes down what was seen.
    if (name.startsWith("crm/navShortcuts")) {
      return null;
    }
    sent.push(name, ...linesOf(plain(args, labels)));
    await soon();
    throw new Error(REFUSED);
  };
  /** Some forms go to an address of the site first. */
  const noteAddress = async (to: string | URL | Request, init?: RequestInit) => {
    sent.push(String(to), ...linesOf(plain(JSON.parse(String(init?.body ?? "{}")), labels)));
    await soon();
    throw new Error(REFUSED);
  };
  const send = async (): Promise<Sent> => {
    sent = [];
    const find = () => all("button").find((each) => isCalled(nameOf(each), save) && !isOff(each));
    press(await appears(`The button ${save}`, find));
    const deadline = performance.now() + SENT_WITHIN_MS;
    while (sent.length === 0 && performance.now() < deadline) {
      // biome-ignore lint/performance/noAwaitInLoops: the call comes a moment after the press
      await soon();
    }
    // While it saves, nothing in the form can be chosen.
    await quiet();
    await appears(`${save} again`, find);
    const asked = all('[aria-invalid="true"]').map((field) => `  asks for ${labelOf(field)}`);
    return sent.length > 0
      ? sent.map((line) => line.replace(MADE_UP_ID, "<made-up id>"))
      : [NOT_SENT, ...new Set(asked)];
  };
  const record: string[] = [];

  async function takeEach(label: string, path: string, usual: Sent) {
    const list = listNamed(label);
    const chosen = list ? chosenIn(list) : "";
    for (const name of await namesIn(label)) {
      const before = new Set(listNames());
      // biome-ignore lint/performance/noAwaitInLoops: one choice after another
      await take(label, name);
      const brought = listNames().filter((each) => !before.has(each));
      await fillIn({}, form.typed);
      record.push(`  ${path}${label}: ${name}`, ...differences(usual, await send()));
      if (!path) {
        for (const each of brought) {
          // biome-ignore lint/performance/noAwaitInLoops: one list after another
          await takeEach(each, `${label}: ${name}, `, usual);
        }
      }
    }
    await take(label, chosen);
    await fillIn(form.choose, form.typed);
  }

  try {
    for (const name of form.press ?? []) {
      // biome-ignore lint/performance/noAwaitInLoops: one press opens what holds the next
      await click(name);
    }
    await appears("The form", () => front().querySelector(FIELDS) ?? undefined);
    await onceStill(backend.idle, () => [nameOf(front())]);
    Object.assign(backend.client, { action: note, mutation: note });
    globalThis.fetch = Object.assign(noteAddress, { preconnect: fetch.preconnect });
    for (const words of form.tick ?? []) {
      tickNamed(words);
      // biome-ignore lint/performance/noAwaitInLoops: one tick after another
      await quiet();
    }
    await fillIn(form.choose, form.typed);
    const usual = await send();
    if (usual[0] === NOT_SENT) {
      throw new Error(`The form is filled in and ${usual.join(", ")}: ${nameOf(front())}`);
    }
    record.push(...usual);
    for (const label of listNames().filter((each) => each !== form.leave)) {
      // biome-ignore lint/performance/noAwaitInLoops: one list after another
      await takeEach(label, "", usual);
      const left = differences(usual, await send());
      // What an answer brought has to go with it.
      record.push(...(left.length > 0 ? [`  ${label} as it was`, ...left] : []));
    }
    // One box of each group is enough: they are drawn by the same few lines.
    for (const [group, index] of firstBoxes()) {
      const tick = async () => {
        tickBox(all(BOX)[index]);
        await quiet();
      };
      // biome-ignore lint/performance/noAwaitInLoops: one tick after another
      await tick();
      record.push(`  ${group}: one more or less`, ...differences(usual, await send()));
      await tick();
    }
    // A field that came filled in is only tried when something else is typed in it.
    await typeInFields(form.typed, true);
    record.push("  every field typed again", ...differences(usual, await send()));
    return record;
  } finally {
    globalThis.fetch = fetch;
    Object.assign(backend.client, { action, mutation });
    close();
  }
}
