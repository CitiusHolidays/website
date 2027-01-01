import { plain, readEverything } from "@convex/everyFunction/ledger.fixture";
import { currentMoment, onTheMadeUpDate, setMoment } from "@convex/everyFunction/moment.fixture";
import { compareWithRecord } from "@convex/everyFunction/record.fixture";
import { type FunctionReference, getFunctionName } from "convex/server";
import type { Value } from "convex/values";
import { type AppPage, isOff, nameOf, openAppPage, press } from "./flowAppPage";
import { defineFlow } from "./flowRuntime";
import { linesOf } from "./formChoices";
import { type OperationsCompany, sharedOperationsCompany, startAfresh } from "./operationsCompany";
import { DRAWER, everyPlaceOf } from "./operationsPlaces";
import { BETWEEN_LOOKS_MS, onceStill, pause } from "./stillness";

/**
 * What each button on the pages and panels of Operations does: what it opens, what it asks and what it
 * sends. A name that opens somebody else, or a button that does nothing, is another line in the
 * record. The backend notes each call and refuses it, so the company stays as it is.
 */
/** An email has lines of its own, which the record would take for the next button. */
const SPACES = /\s+/g;
const MADE_UP_ID = /[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/g;
/** A list opens its choices, which `everyChoice.flow.tsx` takes one by one. */
const NO_LIST = ':not([role="combobox"]):not([aria-label="Open calendar picker"])';
const REFUSED = "Noted, and not saved";

const placeOf = ({ address }: AppPage) =>
  document.querySelector(address.includes("thing=") ? DRAWER : "main") ?? document.body;
const pressable = (page: AppPage) =>
  [...placeOf(page).querySelectorAll<HTMLElement>(`button${NO_LIST}, a`)].filter(
    (each) => !isOff(each) && nameOf(each)
  );
/**
 * A question or a panel can be code that is still on its way, so a press gets this many looks to show.
 * Looks and not time: a busy computer has fewer of them in a second.
 */
const MOST_LOOKS = 300;
/** What opens can load code of its own, and sends its call only then. */
const QUIET_LOOKS = 40;
const MINUTE_MS = 60_000;
async function untilSomethingShows(look: () => readonly string[]) {
  const before = look().join("\n");
  for (let turn = 0; turn < MOST_LOOKS && look().join("\n") === before; turn += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: one look after another
    await pause(BETWEEN_LOOKS_MS);
  }
}

const addressNow = () => `${window.location.pathname}${window.location.search}`;

async function whatItDoes(company: OperationsCompany, page: AppPage) {
  const { labels } = await readEverything(company);
  const withNames = (text: string) =>
    [...labels].reduce((said, [id, name]) => said.replaceAll(id, name), decodeURIComponent(text));
  const openStill = async () => {
    startAfresh(company.ids);
    // Somebody may open so many passports in a minute.
    setMoment(currentMoment() + MINUTE_MS);
    const opened = await openAppPage(company, page);
    await onceStill(opened.backend.idle, () => [nameOf(placeOf(page))]);
    return opened;
  };
  const first = await openStill();
  const count = pressable(page).length;
  first.close();
  const lines: string[] = [];
  for (let index = 0; index < count; index += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: one press after another, each on a fresh page
    const { backend, close } = await openStill();
    const button = pressable(page)[index];
    if (!button) {
      close();
      throw new Error(`${page.address} has ${index} buttons now, and had ${count}`);
    }
    const name = nameOf(button);
    const done: string[] = [];
    const href = button.getAttribute("href");
    if (href) {
      done.push(`leads to ${withNames(href)}`);
    } else {
      const note = (
        reference: FunctionReference<"action" | "mutation">,
        args: Record<string, Value> = {}
      ) => {
        const sent = linesOf(plain(args, labels)).map((line) => line.trim());
        done.push(`sends ${getFunctionName(reference)} ${sent.join(", ")}`);
        return Promise.reject(new Error(REFUSED));
      };
      const before = addressNow();
      const looked = nameOf(document.body);
      const { action, mutation } = backend.client;
      Object.assign(backend.client, { action: note, mutation: note });
      const look = () => [addressNow(), nameOf(document.body), String(done.length)];
      const shows = untilSomethingShows(look);
      press(button);
      await shows;
      await onceStill(backend.idle, look, { looks: QUIET_LOOKS });
      Object.assign(backend.client, { action, mutation });
      if (addressNow() !== before) {
        done.unshift(`opens ${withNames(addressNow())}`);
      }
      const question = document.querySelector('[role="alertdialog"]');
      if (question) {
        done.push(`asks ${nameOf(question)}`);
      }
      if (done.length === 0) {
        done.push(
          nameOf(document.body) === looked ? "does nothing that shows" : "changes the page"
        );
      }
    }
    lines.push(
      `  ${name}`,
      ...done.map((line) => `    ${line.replace(MADE_UP_ID, "<made-up id>").replace(SPACES, " ")}`)
    );
    close();
  }
  return lines;
}

/** In parts, so that the workers share them. */
const PARTS = {
  "a person": (kind: string) => kind === "person",
  "the other panels": (kind: string) => !(kind.startsWith("page") || kind === "person"),
  "the pages": (kind: string) => kind.startsWith("page"),
};

for (const [part, isIn] of Object.entries(PARTS)) {
  defineFlow(`Every button on ${part} of Operations does the same as before`, () =>
    onTheMadeUpDate(async () => {
      const company = await sharedOperationsCompany();
      const record = new Map<string, string>();
      for (const { kind, name, page } of everyPlaceOf(company, "Admin")) {
        if (isIn(kind)) {
          // biome-ignore lint/performance/noAwaitInLoops: one page or panel after another
          const lines = await whatItDoes(company, page);
          record.set(kind, `${record.get(kind) ?? ""}${name}\n${lines.join("\n")}\n`);
        }
      }
      const difference = compareWithRecord("openings", record, {
        accept: "bun run test:screen-records",
        at: new URL("./records/", import.meta.url),
        isPart: true,
        path: "src/flows/records",
        who: "The Operations area",
      });
      if (difference) {
        throw new Error(difference);
      }
    })
  );
}
