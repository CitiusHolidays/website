import { readFileSync } from "node:fs";
import { fromAny } from "@total-typescript/shoehorn";
// biome-ignore lint/performance/noNamespaceImport: happy-dom names its own fields this way only.
import * as PropertySymbol from "happy-dom/lib/PropertySymbol.js";
import { isRuntimeString } from "@/lib/runtimeValues";
import type { AnythingByName, TextByName } from "./anything";
import { type AppStyles, isKept, type StyleRule } from "./styles";

const COMBINATOR = /[\s>+~]+(?![^[]*\])/;
const FIRST_CLASS = /\.((?:\\.|[\w-])+)/;
const IMPORTANT = /\s*!important$/;
const CONTAINER_NAME = /^(?!not\b)[\w-]+\s+(?=\(|not\b)/;
const SPACES = /\s+/;

export interface Device {
  height: number;
  /** A touch screen without a mouse. */
  phone: boolean;
  width: number;
}

const REM = 16;
/** What a page, a window and a record beside its page leave for their content on a wide screen. */
const SIDEBAR = 300;
const DIALOG = 640;
const DRAWER = 520;

let device: Device = { height: 1000, phone: false, width: 1440 };
const FONT_SIZED = /r?em$/;
const FEATURE = /^\s*([\w-]+)\s*(?::\s*(.+))?$/;
const WIDTH_RANGE = /^\s*width\s*(>=|<=|<|>)\s*([\d.]+\w+)\s*$/;
const AND = /\s+and\s+/;
const LEADING_ONLY = /^only\s+/;
const OUTER_BRACKETS = /^\(+|\)+$/g;
const NOT_ALL_AND = /^not all and (.+)$/;

let rules: StyleRule[] = [];
let byClass = new Map<string, StyleRule[]>();
let general: StyleRule[] = [];
const mediaAnswers = new Map<string, boolean>();

const lengthOf = (text: string) => {
  const value = Number.parseFloat(text);
  return FONT_SIZED.test(text) ? value * REM : value;
};

/** One bracket of a media or container query: `(min-width: 64rem)`, `(width >= 40rem)`, `(hover: hover)`. */
function featureHolds(feature: string, width: number): boolean {
  const [, name = "", value = ""] = FEATURE.exec(feature) ?? [];
  const range = WIDTH_RANGE.exec(feature);
  if (range) {
    const size = lengthOf(range[2] ?? "0");
    const holds = {
      "<": width < size,
      "<=": width <= size,
      ">": width > size,
      ">=": width >= size,
    };
    return holds[fromAny<keyof typeof holds, unknown>(range[1])];
  }
  switch (name) {
    case "min-width":
      return width >= lengthOf(value);
    case "max-width":
      return width <= lengthOf(value);
    case "min-height":
      return device.height >= lengthOf(value);
    case "max-height":
      return device.height <= lengthOf(value);
    case "prefers-reduced-motion":
      return value !== "no-preference";
    case "hover":
    case "any-hover":
      return device.phone ? value === "none" : value !== "none";
    case "pointer":
    case "any-pointer":
      return device.phone ? value === "coarse" : value === "fine";
    case "orientation":
      return value === (device.height >= device.width ? "portrait" : "landscape");
    case "prefers-color-scheme":
      return value === "light";
    default:
      return false;
  }
}

function partHolds(query: string, width: number): boolean {
  const text = query.trim();
  if (text.startsWith("not ")) {
    return !partHolds(text.slice(4), width);
  }
  return text.split(AND).every((part) => {
    const word = part.trim().replace(LEADING_ONLY, "");
    if (word.startsWith("not ")) {
      return !partHolds(word.slice(4), width);
    }
    if (word === "print") {
      return false;
    }
    if (word === "screen" || word === "all" || word === "") {
      return true;
    }
    return featureHolds(word.replace(OUTER_BRACKETS, ""), width);
  });
}

function queryHolds(query: string, width: number) {
  return query.split(",").some((part) => {
    const text = part.trim();
    // `not all and (min-width: 48rem)` turns the whole of what follows around.
    const turned = NOT_ALL_AND.exec(text);
    return turned ? !partHolds(turned[1] ?? "", width) : partHolds(text, width);
  });
}

export function mediaHolds(query: string) {
  let answer = mediaAnswers.get(query);
  if (answer === undefined) {
    answer = queryHolds(query, device.width);
    mediaAnswers.set(query, answer);
  }
  return answer;
}

/** There is no layout, so a container is as wide as the window, record or page it stands in. */
function containerWidth(element: Element) {
  if (device.width < 1024) {
    return device.width - 32;
  }
  const around = element.closest('[data-testid="portal-record-drawer"], [role="dialog"]');
  if (!around) {
    return device.width - SIDEBAR;
  }
  return around.getAttribute("data-testid") === "portal-record-drawer" ? DRAWER : DIALOG;
}

export function loadStyles(path: string) {
  // SAFETY: styles.ts is the only writer of this file.
  ({ rules } = JSON.parse(readFileSync(path, "utf8")) as AppStyles);
  byClass = new Map();
  general = [];
  for (const rule of rules) {
    // The last class of the selector that is not inside brackets names the element itself.
    const own = rule.selector.replace(/:(?:not|has|is|where)\((?:[^()]|\([^()]*\))*\)/g, "");
    const last = own.split(COMBINATOR).at(-1) ?? "";
    const name = FIRST_CLASS.exec(last)?.[1]?.replace(/\\(.)/g, "$1");
    if (name) {
      byClass.set(name, [...(byClass.get(name) ?? []), rule]);
    } else {
      general.push(rule);
    }
  }
}

export function setDevice(next: Device) {
  device = next;
  mediaAnswers.clear();
}

export const currentDevice = () => device;

/** What a browser answers for a property nobody set. */
const UNSET: TextByName = {
  "animation-name": "none",
  contain: "none",
  direction: "ltr",
  "font-size": "16px",
  height: "auto",
  opacity: "1",
  overflow: "visible",
  "overflow-x": "visible",
  "overflow-y": "visible",
  position: "static",
  transform: "none",
  "transition-duration": "0s",
  width: "auto",
  "z-index": "auto",
};
const INHERITED = new Set(["direction"]);

const inlineStyle = (element: Element, property: string) =>
  new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`)
    .exec(element.getAttribute("style") ?? "")?.[1]
    ?.replace(IMPORTANT, "")
    .trim();

function styleValue(element: Element, property: string): string {
  if (property === "display") {
    return displayOf(element);
  }
  if (property === "pointer-events") {
    return look(element).pressed ? "auto" : "none";
  }
  if (property === "visibility") {
    return isVisible(element) ? "visible" : "hidden";
  }
  const inline = inlineStyle(element, property);
  if (inline) {
    return inline;
  }
  return INHERITED.has(property) && element.parentElement
    ? styleValue(element.parentElement, property)
    : (UNSET[property] ?? "");
}

/** The window's own `getComputedStyle`, from the real rules for what shows and the page's inline styles. */
export function computedStyle(element: Element) {
  const read = (property: string) => styleValue(element, property);
  return new Proxy<AnythingByName>(
    {},
    {
      get: (_, name) => {
        if (name === "getPropertyValue") {
          return read;
        }
        return isRuntimeString(name)
          ? read(name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`))
          : undefined;
      },
    }
  );
}

const BLOCKS = new Set(
  "ADDRESS ARTICLE ASIDE BLOCKQUOTE BODY DD DETAILS DIALOG DIV DL DT FIELDSET FIGCAPTION FIGURE FOOTER FORM H1 H2 H3 H4 H5 H6 HEADER HR HTML LEGEND MAIN NAV OL P PRE SECTION SUMMARY UL".split(
    " "
  )
);
const NEVER_SHOWN = new Set("HEAD LINK META NOSCRIPT SCRIPT STYLE TEMPLATE TITLE".split(" "));
const TABLE_PARTS = new Map([
  ["LI", "list-item"],
  ["TABLE", "table"],
  ["TBODY", "table-row-group"],
  ["TD", "table-cell"],
  ["TFOOT", "table-footer-group"],
  ["TH", "table-cell"],
  ["THEAD", "table-header-group"],
  ["TR", "table-row"],
]);

function tagDisplay({ tagName }: Element) {
  const name = tagName.toUpperCase();
  if (NEVER_SHOWN.has(name)) {
    return "none";
  }
  return TABLE_PARTS.get(name) ?? (BLOCKS.has(name) ? "block" : "inline");
}

function applies(rule: StyleRule, element: Element) {
  const isAsked = rule.conditions.every(({ name, params }) => {
    if (name === "media") {
      return mediaHolds(params);
    }
    if (name === "container") {
      const asked = params.replace(CONTAINER_NAME, "");
      return queryHolds(asked, containerWidth(element));
    }
    return name === "supports";
  });
  if (!isAsked) {
    return false;
  }
  // happy-dom calls a part that holds only words empty.
  if (rule.selector.includes(":empty") && element.childNodes.length > 0) {
    return false;
  }
  try {
    return element.matches(rule.selector);
  } catch {
    return false;
  }
}

const beats = (one: StyleRule, other: StyleRule) =>
  Number(one.important) - Number(other.important) ||
  (one.important ? other.layer - one.layer : one.layer - other.layer) ||
  one.weight - other.weight ||
  one.order - other.order;

function winnersFor(element: Element) {
  const winners: Partial<Record<StyleRule["property"], StyleRule>> = {};
  const consider = (rule: StyleRule) => {
    const winner = winners[rule.property];
    if ((!winner || beats(rule, winner) > 0) && applies(rule, element)) {
      winners[rule.property] = rule;
    }
  };
  for (const name of (element.getAttribute("class") ?? "").split(SPACES)) {
    for (const rule of byClass.get(name) ?? []) {
      consider(rule);
    }
  }
  for (const rule of general) {
    consider(rule);
  }
  return winners;
}

const PERCENT = /^([\d.]+)%$/;
const AT_REST = { opacity: "1", transform: "none" };

/** The value a style rests at, once nothing moves. Throws for one that a flow does not know. */
export function restingStyle(element: Element, property: string): string {
  if (!isKept(property)) {
    throw new Error(`Flows do not know the style ${property}. A real browser does`);
  }
  if (property !== "opacity" && property !== "transform") {
    return styleValue(element, property);
  }
  const rule = winnersFor(element)[property];
  const inline = rule?.important ? undefined : inlineStyle(element, property);
  const value = inline ?? rule?.value ?? AT_REST[property];
  if (value.includes("var(")) {
    throw new Error(`Flows do not know what ${property}: ${value} comes to. A real browser does`);
  }
  const [, percent] = PERCENT.exec(value) ?? [];
  return percent ? String(Number(percent) / 100) : value;
}

function styleOf(element: Element) {
  const winners = winnersFor(element);
  const inline = element.getAttribute("style") ?? "";
  const own = (property: string) =>
    new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([\\w-]+)`).exec(inline)?.[1];
  const presses = winners["pointer-events"];
  return {
    display:
      (winners.display?.important ? undefined : own("display")) ??
      winners.display?.value ??
      tagDisplay(element),
    presses: (presses?.important ? undefined : own("pointer-events")) ?? presses?.value,
    visibility:
      (winners.visibility?.important ? undefined : own("visibility")) ?? winners.visibility?.value,
  };
}

interface Shown {
  display: string;
  drawn: boolean;
  /** Whether a press can land on it: `pointer-events: none` lets it through to what lies behind. */
  pressed: boolean;
  visible: boolean;
}

/** Answers hold while the page stands still: one look at the page asks many times about the same parts. */
let answers: Map<Element, Shown> | null = null;

export function duringOneLook<Result>(ask: () => Result): Result {
  if (answers) {
    return ask();
  }
  answers = new Map();
  everything = null;
  try {
    return ask();
  } finally {
    answers = null;
    everything = null;
  }
}

function shownIn(element: Element, known: Map<Element, Shown>): Shown {
  const earlier = known.get(element);
  if (earlier) {
    return earlier;
  }
  const parent = element.parentElement;
  const around = parent ? shownIn(parent, known) : null;
  let answer: Shown;
  if (around && !around.drawn) {
    answer = { display: "none", drawn: false, pressed: false, visible: false };
  } else {
    const { display, presses, visibility } = styleOf(element);
    const isFolded =
      parent?.tagName === "DETAILS" &&
      !parent.hasAttribute("open") &&
      element.tagName !== "SUMMARY";
    const drawn = display !== "none" && !isFolded;
    const inherited = around?.visible ?? true;
    const isSeen =
      visibility === undefined || visibility === "inherit" ? inherited : visibility === "visible";
    const pressed =
      presses === undefined || presses === "inherit"
        ? (around?.pressed ?? true)
        : presses !== "none";
    answer = { display, drawn, pressed, visible: drawn && isSeen };
  }
  known.set(element, answer);
  return answer;
}

const look = (element: Element) => duringOneLook(() => shownIn(element, answers ?? new Map()));

const CHILDREN: symbol = PropertySymbol.elementArray;
/** The elements in an element. happy-dom's own list, because its `children` builds a new object. */
export const childrenOf = (parent: Document | Element): Element[] =>
  fromAny<Record<symbol, Element[]>, unknown>(parent)[CHILDREN] ?? [];

let everything: { elements: Element[]; root: Document | Element } | null = null;

/** Every element below this one, in the page's order. */
export function elementsIn(root: Document | Element): Element[] {
  if (answers && everything?.root === root) {
    return everything.elements;
  }
  const elements: Element[] = [];
  const visit = (parent: Document | Element) => {
    for (const child of childrenOf(parent)) {
      elements.push(child);
      visit(child);
    }
  };
  visit(root);
  if (answers && root.nodeType !== 1) {
    everything = { elements, root };
  }
  return elements;
}

export const displayOf = (element: Element) => look(element).display;
/** Part of the page's boxes, though it can still be see-through. */
/** Whether a press on this part lands on it or on something in it. */
export const takesPresses = (element: Element): boolean =>
  look(element).pressed || childrenOf(element).some(takesPresses);
export const isDrawn = (element: Element) => element.isConnected && look(element).drawn;
export const isVisible = (element: Element) => element.isConnected && look(element).visible;
