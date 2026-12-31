import { fromAny } from "@total-typescript/shoehorn";
import { expect as expectValue } from "vitest";
import { isRuntimeFunction, isRuntimeObject, isRuntimeString } from "@/lib/runtimeValues";
import { nameOf, shownText, squash } from "./accessibility";
import type { Anything, AnythingByName } from "./anything";
import { FlowLocator, isChecked, isDisabled, type Words, wordsMatch } from "./locator";
import { FlowTab, ORIGIN } from "./tab";
import { duringOneLook, isVisible, restingStyle } from "./visibility";

/** Playwright's own waiting time for a claim, which `playwright.config.ts` sets for its specs. */
const EXPECT_MS = 15_000;

interface Wait {
  timeout?: number;
}

/** What is there now, in words, when a claim does not hold. Null when it does. */
/** What `expect(...)` gives: a claim for each name. */
type Claims = AnythingByName;

type Check = (found: Element[]) => string | null;

const one =
  (check: (part: HTMLElement) => string | null): Check =>
  (parts) => {
    if (parts.length > 1) {
      return `it is ${parts.length} parts`;
    }
    const [part] = parts;
    // SAFETY: a spec asks about parts of a page, which are all HTML or SVG elements.
    return part ? check(part as HTMLElement) : "it is not there";
  };

const says = (isTrue: boolean, instead: string) => (isTrue ? null : instead);

interface TextOptions extends Wait {
  ignoreCase?: boolean;
  useInnerText?: boolean;
}

const textOf = (part: HTMLElement, useInnerText?: boolean) =>
  squash(useInnerText ? shownText(part) : (part.textContent ?? ""));

function holdsText(text: string, wanted: Words, whole: boolean, ignoreCase?: boolean) {
  if (!isRuntimeString(wanted)) {
    return wordsMatch(text, wanted);
  }
  const cased = (words: string) => (ignoreCase ? words.toLowerCase() : words);
  const [found, asked] = [cased(text), cased(squash(wanted))];
  return whole ? found === asked : found.includes(asked);
}

function textCheck(
  wanted: Words | readonly Words[],
  whole: boolean,
  { ignoreCase, useInnerText }: TextOptions = {}
): Check {
  if (Array.isArray(wanted)) {
    const list = fromAny<readonly Words[], typeof wanted>(wanted);
    return (parts) => {
      const texts = parts.map((part) => textOf(fromAny<HTMLElement, Element>(part), useInnerText));
      const isTrue =
        texts.length === list.length &&
        list.every((each, index) => holdsText(texts[index] ?? "", each, whole, ignoreCase));
      return says(isTrue, `the texts are ${JSON.stringify(texts)}`);
    };
  }
  const single = fromAny<Words, typeof wanted>(wanted);
  return one((part) => {
    const text = textOf(part, useInnerText);
    return says(holdsText(text, single, whole, ignoreCase), `its text is "${text.slice(0, 600)}"`);
  });
}

const partClaims = {
  toBeAttached: () => (found: Element[]) => says(found.length > 0, "it is not there"),
  toBeChecked: () => one((part) => says(isChecked(part), "it is not checked")),
  toBeDisabled: () => one((part) => says(isDisabled(part), "it is enabled")),
  toBeEnabled: () => one((part) => says(!isDisabled(part), "it is disabled")),
  toBeFocused: () =>
    one((part) => {
      const holder = document.activeElement;
      return says(
        holder === part,
        `the focus is on ${holder?.tagName.toLowerCase()} "${holder ? nameOf(holder) : ""}"`
      );
    }),
  toBeHidden: () => (found: Element[]) => says(!found.some(isVisible), "it is on screen"),
  toBeInViewport: () =>
    one((part) => {
      // Without a layout, what a jump brought into view is what the page was asked to scroll to.
      const { jumpedTo } = frontOf(part);
      const isNear = jumpedTo !== null && (jumpedTo.contains(part) || part.contains(jumpedTo));
      return says(isNear, "the page did not move to it");
    }),
  toBeVisible: () => one((part) => says(isVisible(part), "it is not visible")),
  toContainText: (wanted: Words | readonly Words[], options?: TextOptions) =>
    textCheck(wanted, false, options),
  toHaveAccessibleName: (wanted: Words) =>
    one((part) => says(holdsText(nameOf(part), wanted, true), `its name is "${nameOf(part)}"`)),
  toHaveAttribute: (name: string, wanted?: Words) =>
    one((part) => {
      const value = part.getAttribute(name);
      if (value === null) {
        return `it has no ${name}`;
      }
      const isTrue =
        wanted === undefined || (isRuntimeString(wanted) ? value === wanted : wanted.test(value));
      return says(isTrue, `its ${name} is "${value}"`);
    }),
  toHaveCount: (count: number) => (found: Element[]) =>
    says(found.length === count, `there are ${found.length}, not ${count}`),
  /** As it is once nothing moves: an animation here ends at once. */
  toHaveCSS: (property: string, wanted: Words) =>
    one((part) => {
      const value = restingStyle(part, property);
      const isTrue = isRuntimeString(wanted) ? value === wanted : wanted.test(value);
      return says(isVisible(part) && isTrue, `its ${property} is ${value}`);
    }),
  toHaveText: (wanted: Words | readonly Words[], options?: TextOptions) =>
    textCheck(wanted, true, options),
  toHaveValue: (wanted: Words) =>
    one((part) => {
      const { value } = fromAny<HTMLInputElement, HTMLElement>(part);
      const isTrue = isRuntimeString(wanted) ? value === wanted : wanted.test(value);
      return says(isTrue, `its value is "${value}"`);
    }),
};

/** The only claims whose "not" a part that is not there can prove. It has no text, name or state. */
const ABSENCE_IS_NO = new Set(["toBeAttached", "toBeInViewport", "toBeVisible", "toHaveCount"]);

let front: FlowTab | null = null;
const frontOf = (_part: Element) => {
  if (!front) {
    throw new Error("No tab is on screen");
  }
  return front;
};

const tabOf = (locator: FlowLocator) => fromAny<FlowTab, unknown>(locator.page());

const softFaults: Error[] = [];
export const takeSoftFaults = () => softFaults.splice(0);

type Outcome = (error: Error) => void;
const thrown: Outcome = (error) => {
  throw error;
};

function locatorClaims(locator: FlowLocator, message: string | undefined, turned: boolean) {
  const tab = tabOf(locator);
  return new Proxy<Claims>(
    {},
    {
      get: (_, name) => {
        if (name === "not") {
          return locatorClaims(locator, message, !turned);
        }
        if (!Object.hasOwn(partClaims, name)) {
          throw new Error(`Flows do not know the claim ${String(name)}`);
        }
        const make = fromAny<(...args: Anything[]) => Check, unknown>(
          partClaims[fromAny<keyof typeof partClaims, string | symbol>(name)]
        );
        return async (...args: Anything[]) => {
          const check = make(...args);
          const last = args.at(-1);
          // SAFETY: the options of a claim come last, and only they have a timeout.
          const options = (isRuntimeObject(last) && "timeout" in last ? last : undefined) as
            | Wait
            | undefined;
          let instead: string | null = null;
          await tab.bringToFront();
          front = tab;
          const held = await tab.until(
            () =>
              duringOneLook(() => {
                const found = locator.now();
                instead = check(found);
                const isTrue = turned
                  ? instead !== null && (found.length > 0 || ABSENCE_IS_NO.has(String(name)))
                  : instead === null;
                return isTrue || undefined;
              }),
            options?.timeout ?? EXPECT_MS
          );
          if (!held) {
            const what = `${message ? `${message}: ` : ""}${locator} ${turned ? "not " : ""}${String(name)}(${args
              .map((arg) => (arg instanceof RegExp ? String(arg) : JSON.stringify(arg)))
              .join(", ")})`;
            throw tab.failure(turned ? `${what} does not hold` : `${what}: ${instead}`);
          }
        };
      },
    }
  );
}

function tabClaims(tab: FlowTab, message: string | undefined, turned: boolean): Claims {
  return {
    get not() {
      return tabClaims(tab, message, !turned);
    },
    toHaveURL: async (
      wanted: RegExp | string | ((url: URL) => boolean),
      { timeout = EXPECT_MS }: Wait = {}
    ) => {
      await tab.bringToFront();
      const matches = () => {
        const now = tab.url();
        if (isRuntimeFunction(wanted)) {
          return fromAny<(url: URL) => boolean, unknown>(wanted)(new URL(now));
        }
        if (wanted instanceof RegExp) {
          return wanted.test(now);
        }
        return now === new URL(String(wanted), ORIGIN).href;
      };
      if (!(await tab.until(() => matches() !== turned || undefined, timeout))) {
        throw tab.failure(
          `${message ? `${message}: ` : ""}the address is ${tab.url()}, ${turned ? "which it may not be" : `not ${String(wanted)}`}`
        );
      }
    },
  };
}

/** Asks again until it holds, letting the page go on in between. */
async function again(work: () => Promise<void>, timeout: number) {
  const { front: tab } = world;
  if (!tab) {
    await work();
    return;
  }
  let refusal: unknown;
  const held = await tab.until(async () => {
    try {
      await work();
      return true;
    } catch (caught) {
      refusal = caught;
      return false;
    }
  }, timeout);
  if (!held) {
    throw refusal;
  }
}

interface World {
  front: FlowTab | null;
}
let world: World = { front: null };
export const setWorld = (next: { front: FlowTab | null }) => {
  world = next;
};

function claims(value: Anything, message: string | undefined, fail: Outcome) {
  if (value instanceof FlowLocator) {
    return locatorClaims(value, message, false);
  }
  if (value instanceof FlowTab) {
    return tabClaims(value, message, false);
  }
  const plain = fromAny<Claims, unknown>(expectValue(value, message));
  if (isRuntimeFunction(value)) {
    return Object.assign(Object.create(plain), {
      toPass: ({ timeout = 60_000 }: Wait = {}) =>
        again(fromAny<() => Promise<void>, unknown>(value), timeout),
    });
  }
  return withValue(plain, value, fail);
}

/** Says what the value is, which vitest cuts short, and hands a failure on. */
function withValue(plain: Claims, value: Anything, fail: Outcome): Claims {
  return new Proxy(plain, {
    get: (target, name) => {
      const claim = target[name];
      if (name === "not") {
        return withValue(fromAny<Claims, Anything>(claim), value, fail);
      }
      return isRuntimeFunction(claim)
        ? (...args: Anything[]) => {
            try {
              fromAny<(...given: Anything[]) => void, unknown>(claim).apply(target, args);
            } catch (caught) {
              const error = caught instanceof Error ? caught : new Error(String(caught));
              error.message += `\nIt is ${JSON.stringify(value)?.slice(0, 2000)}`;
              fail(error);
            }
          }
        : claim;
    },
  });
}

interface Asserted {
  [claim: string | symbol]: (...given: Anything[]) => void;
}

function poll(
  read: () => Anything,
  options?: string | { message?: string; timeout?: number }
): Claims {
  const { message, timeout = EXPECT_MS } = isRuntimeString(options)
    ? { message: options }
    : (options ?? {});
  const make = (turned: boolean): Claims =>
    new Proxy<Claims>(
      {},
      {
        get: (_, name) =>
          name === "not"
            ? make(!turned)
            : (...args: Anything[]) =>
                again(async () => {
                  const value = await read();
                  const claim = expectValue(value, message);
                  const from = fromAny<Asserted, unknown>(turned ? claim.not : claim);
                  from[name]?.(...args);
                }, timeout),
      }
    );
  return make(false);
}

export const expect = Object.assign(
  (value: Anything, message?: string | { message?: string }) =>
    claims(value, isRuntimeString(message) ? message : message?.message, thrown),
  {
    any: expectValue.any,
    anything: expectValue.anything,
    arrayContaining: expectValue.arrayContaining,
    objectContaining: expectValue.objectContaining,
    poll,
    soft: (value: Anything, message?: string) =>
      claims(value, message, (error) => softFaults.push(error)),
    stringContaining: expectValue.stringContaining,
    stringMatching: expectValue.stringMatching,
  }
);
