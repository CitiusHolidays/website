import type { Locator, Page } from "@playwright/test";
import { fromAny } from "@total-typescript/shoehorn";
import { isRuntimeString } from "@/lib/runtimeValues";
import { isHiddenFromReader, labelsOf, nameOf, roleOf, shownText, squash } from "./accessibility";
import type { FlowTab } from "./tab";
import { childrenOf, duringOneLook, elementsIn, isVisible } from "./visibility";

const NOT_TEXT = /^(?:SCRIPT|STYLE|NOSCRIPT|HEAD)$/;
const NAMED_BY_VALUE = /^(?:button|submit)$/;
const SPACES = /\s+/;
const HAS_LABEL = /^(?:BUTTON|INPUT|METER|OUTPUT|PROGRESS|SELECT|TEXTAREA)$/;
const NEXT_SIBLING = /^xpath=following-sibling::([a-z]+)\[1\]$/;
const OTHER_ENGINES = /^(?:xpath|text|css|role)=|>>|:has-text/;

export type Words = RegExp | string;
type Root = Document | Element;
type Find = (root: Root) => Element[];

export function wordsMatch(text: string, wanted: Words, exact = false) {
  const words = squash(text);
  if (!isRuntimeString(wanted)) {
    wanted.lastIndex = 0;
    return wanted.test(words);
  }
  const plain = squash(wanted);
  return exact ? words === plain : words.toLowerCase().includes(plain.toLowerCase());
}

const LEVEL = /^H([1-6])$/i;

interface RoleOptions {
  checked?: boolean;
  disabled?: boolean;
  exact?: boolean;
  expanded?: boolean;
  includeHidden?: boolean;
  level?: number;
  name?: Words;
  pressed?: boolean;
  selected?: boolean;
}

const stateOf = (element: Element, state: string) =>
  element.getAttribute(`aria-${state}`) === "true";

export function isDisabled(element: Element) {
  return (
    element.matches(
      "button:disabled, input:disabled, select:disabled, textarea:disabled, option:disabled"
    ) || element.closest('[aria-disabled="true"]') !== null
  );
}

export const isChecked = (element: Element) =>
  element.matches("input")
    ? fromAny<HTMLInputElement, Element>(element).checked
    : stateOf(element, "checked");

function hasRole(element: Element, role: string, options: RoleOptions) {
  if (roleOf(element) !== role || (!options.includeHidden && isHiddenFromReader(element))) {
    return false;
  }
  if (options.level !== undefined) {
    const level = element.getAttribute("aria-level") ?? LEVEL.exec(element.tagName)?.[1];
    if (Number(level) !== options.level) {
      return false;
    }
  }
  for (const state of ["expanded", "pressed", "selected"] as const) {
    if (options[state] !== undefined && stateOf(element, state) !== options[state]) {
      return false;
    }
  }
  if (options.checked !== undefined && isChecked(element) !== options.checked) {
    return false;
  }
  if (options.disabled !== undefined && isDisabled(element) !== options.disabled) {
    return false;
  }
  return options.name === undefined || wordsMatch(nameOf(element), options.name, options.exact);
}

/** The tags that can have a role without saying so. A role that is missing here is looked for on all. */
interface TagsByRole {
  [role: string]: ReadonlySet<string>;
}
const ROLE_TAGS: TagsByRole = {
  button: new Set(["BUTTON", "INPUT"]),
  cell: new Set(["TD"]),
  checkbox: new Set(["INPUT"]),
  columnheader: new Set(["TH"]),
  combobox: new Set(["INPUT", "SELECT"]),
  dialog: new Set(["DIALOG"]),
  heading: new Set(["H1", "H2", "H3", "H4", "H5", "H6"]),
  img: new Set(["IMG", "SVG", "svg"]),
  link: new Set(["A", "AREA"]),
  menu: new Set(),
  menuitem: new Set(),
  navigation: new Set(["NAV"]),
  option: new Set(["OPTION"]),
  row: new Set(["TR"]),
  spinbutton: new Set(["INPUT"]),
  tab: new Set(),
  tablist: new Set(),
  textbox: new Set(["INPUT", "TEXTAREA"]),
};

const findRole =
  (role: string, options: RoleOptions = {}): Find =>
  (root) => {
    const tags = ROLE_TAGS[role];
    return elementsIn(root).filter(
      (element) =>
        (!tags || tags.has(element.tagName) || element.hasAttribute("role")) &&
        hasRole(element, role, options)
    );
  };

/** The words a search by text looks at: a button's value stands for its words. */
const wordsOf = (element: Element) =>
  element.tagName === "INPUT" && NAMED_BY_VALUE.test(element.getAttribute("type") ?? "")
    ? (element.getAttribute("value") ?? "")
    : (element.textContent ?? "");

/** The smallest parts that hold the words, as a search by text gives them. */
const findText =
  (wanted: Words, exact = false): Find =>
  (root) => {
    const found: Element[] = [];
    const visit = (element: Element): boolean => {
      if (NOT_TEXT.test(element.tagName)) {
        return false;
      }
      const matches = wordsMatch(wordsOf(element), wanted, exact);
      // An exact or a patterned search can fail for the whole and hold for a part of it.
      if (!matches && isRuntimeString(wanted) && !exact) {
        return false;
      }
      let inside = false;
      for (const child of childrenOf(element)) {
        inside = visit(child) || inside;
      }
      if (matches && !inside) {
        found.push(element);
      }
      return matches || inside;
    };
    for (const child of childrenOf(root)) {
      visit(child);
    }
    return found;
  };

const findLabel =
  (wanted: Words, exact = false): Find =>
  (root) =>
    elementsIn(root).filter((element) => {
      const label = element.getAttribute("aria-label");
      if (label !== null && wordsMatch(label, wanted, exact)) {
        return true;
      }
      const by = element.getAttribute("aria-labelledby");
      if (by) {
        return wordsMatch(
          by
            .split(SPACES)
            .map((id) => element.ownerDocument.getElementById(id)?.textContent ?? "")
            .join(" "),
          wanted,
          exact
        );
      }
      return (
        HAS_LABEL.test(element.tagName) &&
        labelsOf(element).some((each) => wordsMatch(each.textContent ?? "", wanted, exact))
      );
    });

const ANCESTOR = /^xpath=ancestor::([a-z]+)\[1\]$/;

function visibleOnly(root: Root, selector: string) {
  if (selector.split(",").some((part) => !part.trim().endsWith(":visible"))) {
    throw new Error(`Flows know :visible only at the end of each part, not in ${selector}`);
  }
  return [...root.querySelectorAll(selector.replaceAll(":visible", ""))].filter(isVisible);
}

function nextSibling(root: Root, tag: string) {
  let next = "tagName" in root ? root.nextElementSibling : null;
  while (next && next.tagName !== tag) {
    next = next.nextElementSibling;
  }
  return next ? [next] : [];
}

const findCss =
  (selector: string): Find =>
  (root) => {
    const ancestor = ANCESTOR.exec(selector);
    if (ancestor) {
      const around = "tagName" in root ? root.parentElement?.closest(ancestor[1] ?? "") : null;
      return around ? [around] : [];
    }
    if (selector.includes(":visible")) {
      return visibleOnly(root, selector);
    }
    const sibling = NEXT_SIBLING.exec(selector)?.[1]?.toUpperCase();
    if (sibling) {
      return nextSibling(root, sibling);
    }
    if (OTHER_ENGINES.test(selector)) {
      throw new Error(`Flows do not know the selector ${selector}`);
    }
    return [...root.querySelectorAll(selector)];
  };

function inPageOrder(root: Root, parts: Element[]) {
  const wanted = new Set(parts);
  return wanted.size < 2 ? [...wanted] : elementsIn(root).filter((one) => wanted.has(one));
}

interface FilterOptions {
  has?: Locator;
  hasNot?: Locator;
  hasNotText?: Words;
  hasText?: Words;
  visible?: boolean;
}

/** The locators a spec holds are ours, whatever type the spec sees. */
const own = (locator: Locator) => fromAny<FlowLocator, unknown>(locator);

/** How long a step waits for its part, as `use.actionTimeout` has it: up to the flow's own limit. */
const ACTION_MS = 30_000;

export class FlowLocator {
  readonly description: string;
  private readonly find: Find;
  private readonly tab: FlowTab;

  constructor(tab: FlowTab, find: Find, description: string) {
    this.tab = tab;
    this.find = find;
    this.description = description;
  }

  private next(step: (parts: Element[], root: Root) => Element[], description: string) {
    return new FlowLocator(
      this.tab,
      (root) => step(this.find(root), root),
      `${this.description}${description}`
    );
  }

  private inside(find: Find, description: string) {
    return this.next((parts, root) => {
      const found = parts.flatMap(find);
      return parts.length < 2 ? found : inPageOrder(root, found);
    }, description);
  }

  within(root: Root) {
    return this.find(root);
  }

  /** The parts there are now. */
  now() {
    return duringOneLook(() => this.find(this.tab.document));
  }

  locator(inner: Locator | string, options?: FilterOptions) {
    const found = isRuntimeString(inner)
      ? this.inside(findCss(inner), ` ${inner}`)
      : this.inside((root) => own(inner).within(root), ` ${own(inner).description}`);
    return options ? found.filter(options) : found;
  }
  getByRole(role: string, options?: RoleOptions) {
    return this.inside(findRole(role, options), describeRole(role, options));
  }
  getByText(text: Words, options?: { exact?: boolean }) {
    return this.inside(findText(text, options?.exact), ` text ${String(text)}`);
  }
  getByLabel(text: Words, options?: { exact?: boolean }) {
    return this.inside(findLabel(text, options?.exact), ` label ${String(text)}`);
  }
  getByTestId(id: string) {
    return this.inside(
      (root) => elementsIn(root).filter((element) => element.getAttribute("data-testid") === id),
      ` test id ${id}`
    );
  }
  filter({ has, hasNot, hasNotText, hasText, visible }: FilterOptions) {
    const holds = (part: Element) =>
      (has === undefined || own(has).within(part).length > 0) &&
      (hasNot === undefined || own(hasNot).within(part).length === 0) &&
      (hasText === undefined || wordsMatch(part.textContent ?? "", hasText)) &&
      (hasNotText === undefined || !wordsMatch(part.textContent ?? "", hasNotText)) &&
      (visible === undefined || isVisible(part) === visible);
    const kind = hasText === undefined ? "" : ` with ${String(hasText)}`;
    return this.next((parts) => parts.filter(holds), kind);
  }
  and(other: Locator) {
    return this.next(
      (parts, root) => {
        const others = new Set(own(other).within(root));
        return parts.filter((part) => others.has(part));
      },
      ` and ${own(other).description}`
    );
  }
  or(other: Locator) {
    return this.next(
      (parts, root) => {
        const others = own(other).within(root);
        return parts.length > 0 && others.length > 0
          ? inPageOrder(root, [...parts, ...others])
          : [...parts, ...others];
      },
      ` or ${own(other).description}`
    );
  }
  first() {
    return this.nth(0);
  }
  last() {
    return this.nth(-1);
  }
  nth(index: number) {
    return this.next((parts) => {
      const part = parts.at(index);
      return part ? [part] : [];
    }, ` #${index}`);
  }
  page() {
    return fromAny<Page, unknown>(this.tab);
  }
  toString() {
    return this.description.trim();
  }

  /** The one part there is, once it is there. Two are a mistake in the spec, as in Playwright. */
  async one(timeout = ACTION_MS, ready: (part: Element) => string | null = () => null) {
    await this.tab.bringToFront();
    let missing = "is not there";
    const part = await this.tab.until(() => {
      const parts = this.now();
      if (parts.length > 1) {
        throw new Error(
          `${this} is ${parts.length} parts: ${parts
            .slice(0, 4)
            .map((each) => each.outerHTML.slice(0, 120))
            .join(" | ")}`
        );
      }
      const [found] = parts;
      const reason = found ? ready(found) : "is not there";
      missing = reason ?? missing;
      return reason === null ? found : undefined;
    }, timeout);
    if (!part) {
      throw this.tab.failure(`${this} ${missing} after ${timeout} ms`);
    }
    return part;
  }

  private async read<Result>(look: (part: HTMLElement) => Result, options?: { timeout?: number }) {
    const part = await this.one(options?.timeout);
    // SAFETY: a spec reads parts of a page, which are all HTML or SVG elements.
    return duringOneLook(() => look(fromAny<HTMLElement, Element>(part)));
  }

  private act(
    options: { timeout?: number } | undefined,
    work: (part: HTMLElement) => Promise<void> | void,
    kind: "any" | "edit" | "press" = "press"
  ) {
    return this.tab.step(async () => {
      const part = await this.one(options?.timeout, (each) => {
        if (kind !== "any" && !isVisible(each)) {
          return "is not visible";
        }
        if (kind !== "any" && isDisabled(each)) {
          return "is disabled";
        }
        return kind === "press" ? this.tab.whatCovers(each) : null;
      });
      await work(fromAny<HTMLElement, Element>(part));
    });
  }

  click(options?: { button?: "left" | "right"; timeout?: number }) {
    return this.act(options, (part) => this.tab.press(part, options?.button));
  }
  tap(options?: { timeout?: number }) {
    return this.act(options, (part) => this.tab.press(part, "left", true));
  }
  hover(options?: { timeout?: number }) {
    return this.act(options, (part) => this.tab.moveTo(part));
  }
  focus(options?: { timeout?: number }) {
    return this.act(options, (part) => part.focus(), "any");
  }
  blur(options?: { timeout?: number }) {
    return this.act(options, (part) => part.blur(), "any");
  }
  press(key: string, options?: { timeout?: number }) {
    return this.act(
      options,
      async (part) => {
        part.focus();
        await this.tab.keyboard.type(key);
      },
      "any"
    );
  }
  fill(value: string, options?: { timeout?: number }) {
    return this.act(options, (part) => this.tab.fill(part, value), "edit");
  }
  clear(options?: { timeout?: number }) {
    return this.fill("", options);
  }
  pressSequentially(text: string, options?: { timeout?: number }) {
    return this.act(
      options,
      (part) => {
        part.focus();
        for (const letter of text) {
          this.tab.typeLetter(letter);
        }
      },
      "edit"
    );
  }
  async check(options?: { timeout?: number }) {
    if (!(await this.isChecked(options))) {
      await this.click(options);
    }
  }
  async uncheck(options?: { timeout?: number }) {
    if (await this.isChecked(options)) {
      await this.click(options);
    }
  }
  selectOption(
    wanted: string | { index?: number; label?: string; value?: string },
    options?: { timeout?: number }
  ) {
    return this.act(options, (part) => this.tab.choose(part, wanted), "edit");
  }
  setInputFiles(
    files: { buffer: Buffer; mimeType: string; name: string },
    options?: { timeout?: number }
  ) {
    return this.act(options, (part) => this.tab.attach(part, files), "any");
  }
  async screenshot({ path = "" }: { path?: string } = {}) {
    await this.one();
    return await this.tab.screenshot({ path });
  }
  scrollIntoViewIfNeeded() {
    return this.act(undefined, () => undefined, "any");
  }

  async waitFor({
    state = "visible",
    timeout = ACTION_MS,
  }: {
    state?: "attached" | "detached" | "hidden" | "visible";
    timeout?: number;
  } = {}) {
    await this.tab.bringToFront();
    const holds = () => {
      const parts = this.now();
      const isShown = parts.some(isVisible);
      return {
        attached: parts.length > 0,
        detached: parts.length === 0,
        hidden: !isShown,
        visible: isShown,
      }[state];
    };
    if (!(await this.tab.until(() => holds() || undefined, timeout))) {
      throw this.tab.failure(`${this} is not ${state} after ${timeout} ms`);
    }
  }

  async count() {
    await this.tab.look();
    return this.now().length;
  }
  async all() {
    const count = await this.count();
    return Array.from({ length: count }, (_, index) => this.nth(index));
  }
  async isVisible() {
    await this.tab.look();
    return duringOneLook(() => this.now().some(isVisible));
  }
  async isHidden() {
    return !(await this.isVisible());
  }
  isChecked(options?: { timeout?: number }) {
    return this.read(isChecked, options);
  }
  isDisabled(options?: { timeout?: number }) {
    return this.read(isDisabled, options);
  }
  async isEnabled(options?: { timeout?: number }) {
    return !(await this.isDisabled(options));
  }
  getAttribute(name: string, options?: { timeout?: number }) {
    return this.read((part) => part.getAttribute(name), options);
  }
  textContent(options?: { timeout?: number }) {
    return this.read((part) => part.textContent, options);
  }
  innerText(options?: { timeout?: number }) {
    return this.read(shownText, options);
  }
  inputValue(options?: { timeout?: number }) {
    return this.read((part) => fromAny<HTMLInputElement, Element>(part).value, options);
  }
  async allInnerTexts() {
    await this.tab.look();
    return duringOneLook(() => this.now().map(shownText));
  }
  async allTextContents() {
    await this.tab.look();
    return this.now().map((part) => part.textContent ?? "");
  }
  evaluate<Result, Arg>(work: (part: Element, arg: Arg) => Result, arg?: Arg) {
    return this.read((part) => work(part, fromAny<Arg, unknown>(arg)));
  }
  async evaluateAll<Result, Arg>(work: (parts: Element[], arg: Arg) => Result, arg?: Arg) {
    await this.tab.look();
    const parts = this.now();
    return duringOneLook(() => work(parts, fromAny<Arg, unknown>(arg)));
  }
  async elementHandle() {
    const part = await this.one();
    return {
      evaluate: <Result, Arg>(work: (element: Element, arg: Arg) => Result, arg?: Arg) =>
        Promise.resolve(work(part, fromAny<Arg, unknown>(arg))),
    };
  }
}

function describeRole(role: string, options?: RoleOptions) {
  return options?.name === undefined ? ` ${role}` : ` ${role} "${String(options.name)}"`;
}

/** The searches that start at the whole page. */
export function searches(tab: FlowTab) {
  const whole = new FlowLocator(
    tab,
    (root) => ("documentElement" in root ? [root.documentElement] : [root]),
    ""
  );
  return {
    getByLabel: whole.getByLabel.bind(whole),
    getByRole: whole.getByRole.bind(whole),
    getByTestId: whole.getByTestId.bind(whole),
    getByText: whole.getByText.bind(whole),
    // The whole document can be asked for itself, as `page.locator("body")` does.
    locator: (selector: Locator | string, options?: FilterOptions) => {
      if (!isRuntimeString(selector)) {
        return whole.locator(selector, options);
      }
      const found = new FlowLocator(tab, findCss(selector), selector);
      return options ? found.filter(options) : found;
    },
  };
}
