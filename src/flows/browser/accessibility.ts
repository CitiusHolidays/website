import type { TextByName } from "./anything";
import { displayOf, isDrawn, isVisible } from "./visibility";

const SPACES = /\s+/;
const SPACES_AT_END = / +$/;
const HOLDS_BOXES = /flex|grid/;
const ENDS_WITH_SPACE = /(?:^|\s)$/;
const BLANKS_AT_END = /\s+$/;

/** What a screen reader, and so a search by role, finds: roles, names and the words on screen. */
export const squash = (text: string) =>
  text
    .replace(/[\u200b\u00ad]/g, "")
    .replace(/\s+/g, " ")
    .trim();

const INPUT_ROLES: TextByName = {
  button: "button",
  checkbox: "checkbox",
  email: "textbox",
  image: "button",
  number: "spinbutton",
  radio: "radio",
  range: "slider",
  reset: "button",
  search: "searchbox",
  submit: "button",
  tel: "textbox",
  text: "textbox",
  url: "textbox",
};

const TAG_ROLES: TextByName = {
  ARTICLE: "article",
  BUTTON: "button",
  DATALIST: "listbox",
  DD: "definition",
  DETAILS: "group",
  DIALOG: "dialog",
  DT: "term",
  FIELDSET: "group",
  FIGURE: "figure",
  H1: "heading",
  H2: "heading",
  H3: "heading",
  H4: "heading",
  H5: "heading",
  H6: "heading",
  HR: "separator",
  LI: "listitem",
  MAIN: "main",
  MENU: "list",
  METER: "meter",
  NAV: "navigation",
  OL: "list",
  OPTGROUP: "group",
  OPTION: "option",
  OUTPUT: "status",
  P: "paragraph",
  PROGRESS: "progressbar",
  TABLE: "table",
  TBODY: "rowgroup",
  TD: "cell",
  TEXTAREA: "textbox",
  TFOOT: "rowgroup",
  THEAD: "rowgroup",
  TR: "row",
  UL: "list",
};

const SECTIONS = "article, aside, main, nav, section";

const namedByAuthor = (element: Element) =>
  Boolean(element.getAttribute("aria-label")?.trim() || element.hasAttribute("aria-labelledby"));

/** The tags whose role depends on where they stand or what they carry. */
interface RolesInPlace {
  [tag: string]: (element: Element) => string | null;
}
const ROLES_IN_PLACE: RolesInPlace = {
  A: (element) => (element.hasAttribute("href") ? "link" : null),
  AREA: (element) => (element.hasAttribute("href") ? "link" : null),
  ASIDE: (element) =>
    !element.parentElement?.closest(SECTIONS) || namedByAuthor(element) ? "complementary" : null,
  FOOTER: (element) => (element.closest(SECTIONS) ? null : "contentinfo"),
  FORM: (element) => (namedByAuthor(element) ? "form" : null),
  HEADER: (element) => (element.closest(SECTIONS) ? null : "banner"),
  IMG: (element) => (element.getAttribute("alt") === "" ? "presentation" : "img"),
  INPUT: (element) => {
    const role = INPUT_ROLES[(element.getAttribute("type") ?? "text").toLowerCase()] ?? null;
    return element.hasAttribute("list") && role === "textbox" ? "combobox" : role;
  },
  SECTION: (element) => (namedByAuthor(element) ? "region" : null),
  SELECT: (element) =>
    element.hasAttribute("multiple") || Number(element.getAttribute("size")) > 1
      ? "listbox"
      : "combobox",
  SVG: () => "img",
  TD: (element) => (element.closest("[role=grid], [role=treegrid]") ? "gridcell" : "cell"),
  TH: (element) => (element.getAttribute("scope") === "row" ? "rowheader" : "columnheader"),
};

function implicitRole(element: Element): string | null {
  const tag = element.tagName.toUpperCase();
  const inPlace = ROLES_IN_PLACE[tag];
  return inPlace ? inPlace(element) : (TAG_ROLES[tag] ?? null);
}

export function roleOf(element: Element) {
  const own = element.getAttribute("role")?.trim().split(SPACES)[0];
  return own || implicitRole(element);
}

/** Left out of a search by role: not drawn, not visible, or hidden from a screen reader. */
export function isHiddenFromReader(element: Element) {
  return !isVisible(element) || element.closest('[aria-hidden="true"]') !== null;
}

const NAMED_BY_CONTENT = new Set(
  "button cell checkbox columnheader gridcell heading link menuitem menuitemcheckbox menuitemradio option radio row rowheader switch tab tooltip treeitem".split(
    " "
  )
);

function isField(element: Element): element is HTMLInputElement {
  return ["INPUT", "SELECT", "TEXTAREA"].includes(element.tagName);
}

export function labelsOf(element: Element): Element[] {
  const labels: Element[] = [];
  if (element.id) {
    labels.push(
      ...element.ownerDocument.querySelectorAll(`label[for=${JSON.stringify(element.id)}]`)
    );
  }
  const around = element.closest("label");
  if (around && !around.hasAttribute("for")) {
    labels.push(around);
  }
  return labels;
}

function referred(element: Element, attribute: string) {
  const ids = element.getAttribute(attribute)?.trim().split(SPACES) ?? [];
  return ids.flatMap((id) => element.ownerDocument.getElementById(id) ?? []);
}

interface Naming {
  /** Set inside a label that is itself hidden: its words still count. */
  hidden: boolean;
  seen: Set<Element>;
}

function wordsIn(element: Element, naming: Naming): string {
  let words = "";
  for (const node of element.childNodes) {
    if (node.nodeType === 3) {
      words += node.textContent ?? "";
    } else if (node.nodeType === 1) {
      // SAFETY: a node of type 1 is an element.
      const child = node as Element;
      const part = nameFrom(child, naming, true);
      const display = displayOf(child);
      words += display.startsWith("inline") || display === "contents" ? part : ` ${part} `;
    }
  }
  return words;
}

function nameFrom(element: Element, naming: Naming, inside: boolean): string {
  if (naming.seen.has(element)) {
    return "";
  }
  naming.seen.add(element);
  if (
    inside &&
    !naming.hidden &&
    (!isVisible(element) || element.getAttribute("aria-hidden") === "true")
  ) {
    return "";
  }
  const label = element.getAttribute("aria-label")?.trim();
  if (label) {
    return label;
  }
  const tag = element.tagName.toUpperCase();
  if (inside && isField(element)) {
    return tag === "SELECT"
      ? ([...element.querySelectorAll("option")].find((option) => option.selected)?.textContent ??
          "")
      : element.value;
  }
  if (tag === "IMG" || (tag === "INPUT" && element.getAttribute("type") === "image")) {
    return element.getAttribute("alt") ?? element.getAttribute("title") ?? "";
  }
  if (tag === "SVG") {
    return element.querySelector("title")?.textContent ?? "";
  }
  const words = wordsIn(element, naming);
  return words.trim() ? words : (element.getAttribute("title") ?? "");
}

/** The accessible name, in the order the standard asks for its sources. */
export function nameOf(element: Element): string {
  const by = referred(element, "aria-labelledby");
  if (by.length > 0) {
    return squash(
      by
        .map((part) => nameFrom(part, { hidden: !isVisible(part), seen: new Set() }, false))
        .join(" ")
    );
  }
  const label = element.getAttribute("aria-label")?.trim();
  if (label) {
    return squash(label);
  }
  const tag = element.tagName.toUpperCase();
  const type = element.getAttribute("type") ?? "";
  if (tag === "INPUT" && ["button", "reset", "submit"].includes(type)) {
    return squash(element.getAttribute("value") ?? "");
  }
  if (isField(element) || tag === "BUTTON") {
    const labels = labelsOf(element);
    if (labels.length > 0) {
      return squash(
        labels
          .map((each) =>
            nameFrom(each, { hidden: !isVisible(each), seen: new Set([element]) }, false)
          )
          .join(" ")
      );
    }
  }
  if (isField(element)) {
    return squash(element.getAttribute("title") ?? element.getAttribute("placeholder") ?? "");
  }
  if (tag === "TABLE" || tag === "FIELDSET" || tag === "FIGURE") {
    const caption = element.querySelector(
      { FIELDSET: "legend", FIGURE: "figcaption", TABLE: "caption" }[tag]
    );
    return squash(caption?.textContent ?? element.getAttribute("title") ?? "");
  }
  if (tag === "IMG" || tag === "SVG" || NAMED_BY_CONTENT.has(roleOf(element) ?? "")) {
    return squash(nameFrom(element, { hidden: false, seen: new Set() }, false));
  }
  return squash(element.getAttribute("title") ?? "");
}

/** The words a person sees, with a new line where a box starts and a tab between a table's cells. */
export function shownText(root: Element): string {
  if (!isDrawn(root)) {
    return root.textContent ?? "";
  }
  let text = "";
  const breakLine = () => {
    text = text.replace(SPACES_AT_END, "");
    if (text !== "" && !text.endsWith("\n")) {
      text += "\n";
    }
  };
  const readWords = (words: string) => {
    text += ENDS_WITH_SPACE.test(text) ? words.trimStart() : words;
  };
  const readChild = (child: Element, holdsBoxes: boolean) => {
    if (child.tagName === "BR") {
      text += "\n";
      return;
    }
    if (!isDrawn(child) || child.tagName === "TEXTAREA" || child.tagName === "SELECT") {
      return;
    }
    const display = displayOf(child);
    if (display === "table-cell") {
      read(child);
      if (child.nextElementSibling) {
        text = `${text.replace(BLANKS_AT_END, "")}\t`;
      }
      return;
    }
    if (!holdsBoxes && (display.startsWith("inline") || display === "contents")) {
      read(child);
      return;
    }
    breakLine();
    read(child);
    breakLine();
  };
  const read = (element: Element) => {
    const holdsBoxes = HOLDS_BOXES.test(displayOf(element));
    const seen = isVisible(element);
    for (const node of element.childNodes) {
      if (node.nodeType === 3 && seen) {
        readWords((node.textContent ?? "").replace(/\s+/g, " "));
      } else if (node.nodeType === 1) {
        // SAFETY: a node of type 1 is an element.
        readChild(node as Element, holdsBoxes);
      }
    }
  };
  read(root);
  return text.trim();
}
