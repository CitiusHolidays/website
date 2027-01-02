import { api } from "@convex/_generated/api";
import { type Company, openCompany } from "@convex/everyFunction/company.fixture";
import { fromAny } from "@total-typescript/shoehorn";
import { ConvexProviderWithAuth, type ConvexReactClient } from "convex/react";
import type { FunctionReference } from "convex/server";
import type { Value } from "convex/values";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import {
  PathnameContext,
  PathParamsContext,
  SearchParamsContext,
} from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { type ComponentType, type ReactNode, useMemo, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import PortalShell from "@/components/portal/PortalShell";
import { speaksToOlderServers } from "@/lib/portal/olderServer";
import { isReturningToPage } from "@/lib/portal/pageLeave";
import { connectFlowBackend, type FlowConnections } from "./flowBackend";
import { startAt } from "./flowPortalRouting";
import { BETWEEN_LOOKS_MS, pause } from "./stillness";

/** Opens any page of the Staff Workspace, as Next.js would, and works it by the names on it. */
const PATIENCE_MS = 5000;
const SPACES = /\s+/g;
const INDIAN_DAY = /^(\d{2})\/(\d{2})\/(\d{4})$/;
export const FIELDS = "form input, form textarea";
const WORDS = new Map([
  ["email", "typed@guides.test"],
  ["number", "7"],
  ["tel", "+919800000077"],
]);
const NOT_TYPED = new Set(["checkbox", "date", "file", "hidden", "radio"]);

const nothing = () => undefined;
const signedIn = {
  fetchAccessToken: async () => "flow",
  isAuthenticated: true,
  isLoading: false,
};
const useSignedIn = () => signedIn;
const go = (how: "pushState" | "replaceState") => (to: string) => {
  window.history[how](null, "", to);
  window.dispatchEvent(new PopStateEvent("popstate"));
};
const router = {
  back: () => window.history.back(),
  bfcacheId: "flow",
  forward: () => window.history.forward(),
  prefetch: nothing,
  push: go("pushState"),
  refresh: nothing,
  replace: go("replaceState"),
};
/** Not `popstate`: that is Back or Forward, which asks first when something is not saved. */
const WRITTEN = "flow:address-written";
function onAddress(changed: () => void) {
  window.addEventListener("popstate", changed);
  window.addEventListener(WRITTEN, changed);
  return () => {
    window.removeEventListener("popstate", changed);
    window.removeEventListener(WRITTEN, changed);
  };
}
const readAddress = () => window.location.href;

/** The address bar around a page of its own. The flow engine opens only the workspace's lists. */
function Address({ children, params }: { children: ReactNode; params: Record<string, string> }) {
  const { pathname, search } = new URL(useSyncExternalStore(onAddress, readAddress, readAddress));
  const searchParams = useMemo(() => new URLSearchParams(search), [search]);
  return (
    <AppRouterContext value={router}>
      <PathnameContext value={pathname}>
        <PathParamsContext value={params}>
          <SearchParamsContext value={searchParams}>{children}</SearchParamsContext>
        </PathParamsContext>
      </PathnameContext>
    </AppRouterContext>
  );
}

export const nameOf = (element: Element) =>
  (element.getAttribute("aria-label") ?? element.textContent ?? "").replace(SPACES, " ").trim();
export const front = () =>
  [...document.querySelectorAll('[role="dialog"]')].at(-1) ?? document.body;

export async function appears<Found>(
  what: string,
  find: () => Found | undefined,
  deadline = performance.now() + PATIENCE_MS
): Promise<Found> {
  const found = find();
  if (found) {
    return found;
  }
  if (performance.now() > deadline) {
    const { pathname, search } = window.location;
    throw new Error(
      `${what} never came at ${pathname}${search}. On screen: ${nameOf(front()).slice(-1200)}`
    );
  }
  await pause(BETWEEN_LOOKS_MS);
  return await appears(what, find, deadline);
}

const labelOf = (field: HTMLInputElement | HTMLTextAreaElement) =>
  field.getAttribute("aria-label") ?? nameOf(field.labels?.[0] ?? field);

/** What somebody else types in the same fields. */
const OTHER_WORDS = new Map([
  ["email", "other@guides.test"],
  ["number", "8"],
  ["tel", "+919800000078"],
]);

/** Types in every field of the form that takes words, and says which. */
export function typeEverywhere(
  typed: Record<string, string>,
  within: Element = front(),
  { fields = FIELDS, isOther = false } = {}
) {
  const words: string[] = [];
  for (const field of within.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(fields)) {
    if (field.disabled || field.readOnly || NOT_TYPED.has(field.type)) {
      continue;
    }
    const label = labelOf(field);
    // The field behind a list of our own has no name. `choose` presses that list.
    if (!label) {
      continue;
    }
    const own = Object.keys(typed).find((each) => label.startsWith(each));
    const usual = (isOther ? OTHER_WORDS : WORDS).get(field.type);
    const word = own
      ? typed[own]
      : (usual ?? `${isOther ? "Other" : "Typed"} ${label.slice(0, 24).trim()}`);
    const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set;
    set?.call(field, word);
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.dispatchEvent(new Event("change", { bubbles: true }));
    field.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    words.push(word.replace(INDIAN_DAY, "$3-$2-$1"));
  }
  return words;
}

/** A press as a mouse makes it: a list of our own opens before the button is let go. */
export function press(target: HTMLElement) {
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup"]) {
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
  }
  target.click();
}

export const says = (part: Element, words: string) => nameOf(part).includes(words);
const optionNamed = <Option extends HTMLElement>(options: Iterable<Option>, words: string) =>
  [...options].find((each) => says(each, words));

/** Chooses in a list of the form, and gives back what a list of the browser's own sends. */
export async function chooseFrom(label: string, words: string) {
  const own = [...front().querySelectorAll<HTMLElement>("button[data-field-label]")].find(
    (each) => each.getAttribute("data-field-label") === label
  );
  if (own) {
    press(own);
    const found = () =>
      optionNamed(document.querySelectorAll<HTMLElement>('[role="option"]'), words);
    press(await appears(`The option ${words}`, found));
    return [];
  }
  const native = await appears(`${words} in the list ${label}`, () => {
    const list = [...front().querySelectorAll("select")].find((each) =>
      [...(each.labels ?? [])].some((name) => nameOf(name).startsWith(label))
    );
    const option = optionNamed(list?.options ?? [], words);
    return list && option ? { list, value: option.value } : undefined;
  });
  native.list.value = native.value;
  native.list.dispatchEvent(new Event("change", { bubbles: true }));
  return [native.value];
}

let company: Promise<Company> | null = null;

/**
 * Ticks a box as a person does. Inside its label a press is for the browser's own box: happy-dom sends
 * one on the drawn box to both, which ticks it and takes the tick away again. Chromium ticks it once.
 */
export function tickBox(box: HTMLElement) {
  const own = box.closest("label")?.querySelector<HTMLElement>('input[type="checkbox"]');
  (own ?? box).click();
}

/** A box to tick is pressed by its name as well. */
const PRESSED = 'button:not([disabled]), a, [role="checkbox"]';
const CHOICES = 'form button[role="combobox"]';
const MOST_CHOICES = 60;
export const NO_CHOICE = /^(?:Choose|Select)\b|^$/;
const textOf = (list?: Element) => (list?.textContent ?? "").trim();
export const isOff = (part: Element) =>
  part.matches('[aria-disabled="true"], [disabled], [data-disabled]') ||
  part.closest("fieldset[disabled]") !== null;

/**
 * Takes another option in every list of choices the form in front has, and names those that go on
 * showing the old one. Somebody else takes the last one and not the first.
 */
export async function deadChoices(isOther = false) {
  const dead: string[] = [];
  const lists = () => [...front().querySelectorAll<HTMLElement>(CHOICES)];
  for (let index = 0; index < Math.min(lists().length, MOST_CHOICES); index += 1) {
    const list = lists()[index];
    if (isOff(list)) {
      continue;
    }
    const shown = textOf(list);
    press(list);
    const open = () => document.getElementById(list.getAttribute("aria-controls") ?? "");
    // biome-ignore lint/performance/noAwaitInLoops: one list is open at a time
    await appears("The choices", () => open()?.querySelector('[role="option"]') ?? undefined);
    const other = [...(open()?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])]
      .filter((each) => !(isOff(each) || NO_CHOICE.test(nameOf(each)) || nameOf(each) === shown))
      .at(isOther ? -1 : 0);
    press(other ?? list);
    if (other) {
      const isTaken = () => textOf(lists()[index]) !== shown || undefined;
      await appears("The choice", isTaken, performance.now() + 500).catch(() =>
        dead.push(`${shown} stays when ${nameOf(other)} is chosen`)
      );
    }
  }
  return dead;
}

/** One made-up company for all flows of this process. */
export async function sharedCompany() {
  company ??= openCompany().then((made) => {
    made.goOn();
    return made;
  });
  return await company;
}

export interface AppPage {
  address: string;
  /** The page the person came from, where the browser's Back leads. */
  behind?: string;
  /** Loads the page, as Next.js would. */
  page: () => Promise<{ default: ComponentType }>;
  params?: Record<string, string>;
  /** Makes the server another one, such as that of an older release, before the page opens. */
  server?: (client: ConvexReactClient) => void;
  who: string;
}

type Person = ReturnType<Company["as"]>;
type Args = Record<string, Value | undefined>;
type Backend = ReturnType<typeof connectFlowBackend>;
type Write = (reference: FunctionReference<"action" | "mutation">, args?: Args) => Promise<Value>;

/** Every write of a page waits, or is refused, until it is let go of. Says how many were asked for. */
export function holdWrites({ client }: Pick<Backend, "client">, refused?: Error) {
  const { action, mutation } = client;
  const answer = Promise.withResolvers<void>();
  let asked = 0;
  const late =
    <Method,>(method: Method): Write =>
    async (reference, args) => {
      asked += 1;
      await answer.promise;
      return await fromAny<Write, Method>(method)(reference, args);
    };
  Object.assign(client, { action: late(action), mutation: late(mutation) });
  if (refused) {
    answer.promise.catch(() => undefined);
    answer.reject(refused);
  }
  const end = () => Object.assign(client, { action, mutation });
  return {
    asked: () => asked,
    /** What comes from now on goes through. What waits already goes on waiting. */
    holdNoMore: end,
    letGo: () => {
      end();
      answer.resolve();
    },
    /** What waited is refused after all, so nothing was stored. */
    refuse: (why: Error) => {
      end();
      answer.promise.catch(() => undefined);
      answer.reject(why);
    },
  };
}

/** Leaves out what a page leaves open, as the real client does on its way to the server. */
const withoutOpen = (args: Args = {}): Args =>
  Object.fromEntries(Object.entries(args).filter(([, value]) => value !== undefined));

const asTheClientSends = (person: Person) => ({
  action: (reference: Parameters<Person["action"]>[0], args?: Args) =>
    person.action(reference, withoutOpen(args)),
  mutation: (reference: Parameters<Person["mutation"]>[0], args?: Args) =>
    person.mutation(reference, withoutOpen(args)),
  query: (reference: Parameters<Person["query"]>[0], args?: Args) =>
    person.query(reference, withoutOpen(args)),
});

/** A record that closes goes Back, and that lands later: on the next page's address, if it has one. */
const LANDS_WITHIN_MS = 600;
let landing = Promise.resolve();
const landed = () =>
  new Promise<void>((resolve) => {
    const done = () => {
      window.removeEventListener("popstate", done);
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(done, LANDS_WITHIN_MS);
    window.addEventListener("popstate", done);
  });

/** The page before may still be saving, and then goes on: Back, or to the record it made. */
let before: Backend | null = null;
const PAUSE_MS = 10;
async function lastPageIsDone(deadline = performance.now() + PATIENCE_MS): Promise<void> {
  await before?.whenIdle();
  await landing;
  await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
  if ((isReturningToPage() || before?.idle() === false) && performance.now() < deadline) {
    await lastPageIsDone(deadline);
  }
}

export async function openAppPage(
  opened: Pick<Company, "as">,
  { address, behind, page, params = {}, server, who }: AppPage,
  connections?: FlowConnections
) {
  const person = opened.as(who);
  const backend = connectFlowBackend(asTheClientSends(person), { connections });
  server?.(backend.client);
  // As ConvexClientProvider.js makes the client of the site.
  speaksToOlderServers(backend.client);
  const access = await person.query(api.crm.staff.getMyPortalAccess, {});
  const { default: Shown } = await page();
  await lastPageIsDone();
  before = backend;
  const { back, pushState, replaceState } = window.history;
  // Next.js hears of an address that a page writes by itself. So does this one, once it is written.
  const heard = (write: typeof pushState): typeof pushState =>
    function told(this: History, ...given) {
      write.apply(this, given);
      queueMicrotask(() => window.dispatchEvent(new Event(WRITTEN)));
    };
  startAt(address, behind);
  Object.assign(window.history, {
    back: () => {
      landing = landed();
      back.call(window.history);
    },
    pushState: heard(pushState),
    replaceState: heard(replaceState),
  });
  const place = document.body.appendChild(document.createElement("div"));
  const drawn = createRoot(place);
  drawn.render(
    <Address params={params}>
      <ConvexProviderWithAuth client={backend.client} useAuth={useSignedIn}>
        <PortalShell access={access}>
          <Shown />
        </PortalShell>
      </ConvexProviderWithAuth>
    </Address>
  );
  /** By its name, or by `row: name` for one that each row of a list has. */
  const button = (wanted: string) =>
    appears(`The button ${wanted}`, () => {
      const [row, name] = wanted.includes(": ") ? wanted.split(": ") : ["", wanted];
      return [...front().querySelectorAll<HTMLElement>(PRESSED)]
        .reverse()
        .find(
          (each) =>
            nameOf(each) === wanted ||
            (nameOf(each) === name && (!row || says(each.closest("tr") ?? each, row)))
        );
    });
  return {
    backend,
    button,
    click: async (name: string) => {
      const found = await button(name);
      found.focus();
      found.click();
      return found;
    },
    close: () => {
      Object.assign(window.history, { back, pushState, replaceState });
      drawn.unmount();
      place.remove();
    },
  };
}
