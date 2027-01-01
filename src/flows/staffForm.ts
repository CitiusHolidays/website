import type { Company } from "@convex/everyFunction/company.fixture";
import { readEverything } from "@convex/everyFunction/ledger.fixture";
import type { ComponentType } from "react";
import {
  appears,
  chooseFrom,
  deadChoices,
  FIELDS,
  front,
  holdWrites,
  nameOf,
  openAppPage,
  typeEverywhere,
} from "./flowAppPage";

/** Fills in a staff form on its own page, the way staff do, and says what was stored of it. */
export interface StaffForm {
  address: string;
  /** Another form stands in the same panel, with a button of its own: only this one is typed in. */
  besideAnother?: boolean;
  /** What to choose in a list, by its label and a part of the option. */
  choose?: Record<string, string>;
  /** What has to be so before the form shows. */
  first?: (company: Company) => Promise<object | null>;
  /** Loads the page this form is on, as Next.js would. */
  page: () => Promise<{ default: ComponentType }>;
  params?: Record<string, string>;
  /** What to press to get to the form, and to send it. */
  press: readonly string[];
  /** Reads back what is not stored as plain words, such as the details of a passport. */
  readBack?: (company: Company) => Promise<object>;
  save: string;
  /** How words are stored that are not kept as they were typed. */
  stored?: Record<string, string>;
  /** Words for a field that does not take any words. */
  typed?: Record<string, string>;
  who: string;
}
const SOON_MS = 40;
const soon = () => new Promise((resolve) => setTimeout(resolve, SOON_MS));

/**
 * Presses the button while the backend is slow, and says what a person could do meanwhile: leave the
 * page by the browser's own sending of the form, send it a second time, or type what is then lost.
 */
async function saveSlowly(
  backend: Parameters<typeof holdWrites>[0],
  button: HTMLElement,
  sent: readonly string[]
) {
  const writes = holdWrites(backend);
  const left: string[] = [];
  const watch = (event: Event) => {
    if (!event.defaultPrevented) {
      left.push(nameOf(button));
    }
  };
  window.addEventListener("submit", watch);
  const started = () => writes.asked() + sent.length;
  const before = started();
  const form = button.closest("form") ?? front();
  button.focus();
  button.click();
  await appears("The saving", () => started() > before || undefined);
  await soon();
  const once = started();
  const open = [...form.querySelectorAll<HTMLInputElement>("input, textarea")].filter(
    (field) =>
      field.isConnected &&
      !(field.disabled || field.readOnly || field.closest("fieldset[disabled]"))
  );
  button.click();
  await soon();
  const again = started() - once;
  window.removeEventListener("submit", watch);
  writes.letGo();
  return { again, left, open: open.map((field) => field.getAttribute("aria-label") ?? field.id) };
}

export async function fillInAndSave(opened: Company, form: StaffForm) {
  const {
    address,
    choose = {},
    page,
    params = {},
    press: steps,
    save,
    readBack,
    stored: kept = {},
    typed = {},
    who,
  } = form;
  await form.first?.(opened);
  const sent: string[] = [];
  let network = Promise.resolve();
  const { fetch } = globalThis;
  globalThis.fetch = Object.assign(
    async (_address: string | URL | Request, init?: RequestInit) => {
      sent.push(String(init?.body));
      await network;
      throw new Error("The flow has no network");
    },
    { preconnect: fetch.preconnect }
  );
  const { backend, button, click, close } = await openAppPage(opened, {
    address,
    page,
    params,
    who,
  });
  try {
    for (const name of steps) {
      // biome-ignore lint/performance/noAwaitInLoops: one press opens what holds the next
      await click(name);
    }
    await appears("The form", () => front().querySelector(`${FIELDS}, form select`) ?? undefined);
    const dead = await deadChoices();
    const own = form.besideAnother ? (await button(save)).closest("form") : null;
    const words = typeEverywhere(typed, own ?? front());
    for (const [label, option] of Object.entries(choose)) {
      // biome-ignore lint/performance/noAwaitInLoops: one choice can bring the next list
      words.push(...(await chooseFrom(label, option)));
    }
    const timesStored = async () => {
      const { before } = await readEverything(opened);
      const read = JSON.stringify((await readBack?.(opened)) ?? "");
      const all =
        JSON.stringify([...before.values()].map((rows) => [...rows.values()])) + sent + read;
      return words.map((word) => all.split(kept[word] ?? word).length);
    };
    const old = await timesStored();
    const answer = Promise.withResolvers<void>();
    network = answer.promise;
    const { again, left, open } = await saveSlowly(backend, await button(save), sent);
    answer.resolve();
    const stored = async () => {
      const now = await timesStored();
      return words.filter((_word, index) => now[index] <= old[index]);
    };
    let missing = await stored();
    // What has to be read back is kept behind a limit of its own, so that is asked seldom.
    const [turns, pause] = readBack ? [6, 400] : [40, 50];
    for (let turn = 0; turn < turns && missing.length > 0; turn += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: it is saved a moment after the press
      await new Promise((resolve) => setTimeout(resolve, pause));
      missing = await stored();
    }
    return {
      again,
      dead,
      failures: backend.failures,
      left,
      missing,
      open,
      screen: nameOf(front()).slice(0, 700),
      words,
    };
  } catch (caught) {
    throw new Error(`${caught}\nBehind it: ${JSON.stringify(backend.failures)}`, {
      cause: caught,
    });
  } finally {
    close();
    globalThis.fetch = fetch;
  }
}
