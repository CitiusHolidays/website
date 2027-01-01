/** Reads a page of the Staff Workspace the way a person checks it: each value with its label. */
const SPACES = /\s+/g;

export const words = (element: Element | null) =>
  (element?.textContent ?? "").replace(SPACES, " ").trim();

/** One line for each cell: `INV-1 | Balance: INR 3,500`. A label and its value elsewhere are one too. */
export function factsIn(place: ParentNode) {
  const lines: string[] = [];
  for (const table of place.querySelectorAll("table")) {
    const heads = [...table.querySelectorAll("thead th")].map(words);
    for (const row of table.querySelectorAll("tbody tr")) {
      const cells = [...row.children].map(words);
      const name = cells.find(Boolean);
      for (const [index, cell] of cells.entries()) {
        if (cell && heads[index]) {
          lines.push(`  ${name} | ${heads[index]}: ${cell}`);
        }
      }
    }
  }
  for (const label of place.querySelectorAll("dt")) {
    lines.push(`  ${words(label)} = ${words(label.nextElementSibling)}`);
  }
  return lines;
}

/** What a person reads as one piece. A button inside a line is a piece of its own. */
const PIECE =
  "a, button, caption, dd, dt, figcaption, h1, h2, h3, h4, label, legend, li, option, p, summary, td, th, [role=alert], [role=status]";
const NOT_READ = "script, style, svg, textarea, [hidden]";
const FIELD = 'input:not([aria-hidden="true"]), select, textarea, [role="checkbox"]';

const REQUIRED = /\s*\* required$/;
const nameOfLabel = (label: Element | null) => words(label).replace(REQUIRED, "");
const nameOfField = (field: Element) => {
  const named = field.getAttribute("aria-label") ?? field.getAttribute("data-field-label");
  const label = field.id ? document.querySelector(`label[for="${field.id}"]`) : null;
  return named ?? nameOfLabel(label ?? field.closest("label"));
};

/** What a field holds, or nothing for a box that is drawn apart from its own. */
function held(field: Element) {
  const box = field.getAttribute("aria-checked");
  if (box !== null) {
    return box === "true" ? "ticked" : "not ticked";
  }
  if (field instanceof HTMLSelectElement) {
    return words(field.selectedOptions[0] ?? null);
  }
  const isBox = field.matches('input[type="checkbox"], input[type="radio"]');
  const isTyped = field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement;
  return isTyped && !isBox ? field.value : undefined;
}

/** The label a cell or an answer stands under. */
function headOf(piece: Element) {
  if (piece.tagName === "DD") {
    return `${words(piece.parentElement?.querySelector("dt") ?? null)} = `;
  }
  const row = piece.closest("tr");
  if (piece.tagName !== "TD" || !row) {
    return "";
  }
  const at = [...row.children].indexOf(piece);
  const head = piece.closest("table")?.querySelectorAll("thead th")[at];
  return `${[...row.children].map(words).find(Boolean)} | ${words(head ?? null)}: `;
}

const pressName = (piece: Element, said: string) => {
  const name = piece.getAttribute("aria-label") ?? said;
  const list = piece.getAttribute("data-field-label");
  const off = piece.matches("[disabled], [aria-disabled=true]") ? ", off" : "";
  const shown = name === said || !said ? name : `${name}: ${said}`;
  return shown && `[${list ? `${list}: ` : ""}${shown}${off}]`;
};

/** The words of each piece and what each field holds, in the order they stand. */
function piecesOf(place: Element) {
  const pieces = new Map<Element, string>();
  const named = new Set<string>();
  const see = (part: Element) => {
    const value = part.matches(FIELD) && !part.closest("[hidden]") ? held(part) : undefined;
    const name = value === undefined ? "" : nameOfField(part);
    // The field behind a list of our own has no name; the list beside it says what it holds.
    if (name) {
      named.add(name);
      pieces.set(part, `${name} holds "${value}"`);
    } else if (part.matches("button, a")) {
      pieces.set(part, "");
    }
  };
  const read = (text: ChildNode) => {
    const parent = text.parentElement;
    if (parent && !parent.closest(NOT_READ)) {
      const piece = parent.closest(PIECE) ?? parent;
      pieces.set(piece, (pieces.get(piece) ?? "") + (text.textContent ?? ""));
    }
  };
  const walk = (parent: Element) => {
    for (const child of parent.childNodes) {
      if (child instanceof Element) {
        see(child);
        walk(child);
      } else if (child.nodeType === Node.TEXT_NODE) {
        read(child);
      }
    }
  };
  walk(place);
  return { named, pieces };
}

/**
 * Every word of a page or panel in the order it is read, with what each field holds. Nothing has to be
 * named here to be seen: words outside the usual places are lines as well.
 */
export function everythingIn(place: Element) {
  const { named, pieces } = piecesOf(place);
  return [...pieces].flatMap(([piece, text]) => {
    const said = text.replace(SPACES, " ").trim();
    // The label of a field stands with what it holds.
    const isLabel = piece.matches("label") && named.has(nameOfLabel(piece));
    const line = piece.matches("button, a")
      ? pressName(piece, said)
      : said && !isLabel && `${headOf(piece)}${said}`;
    return line ? [`  ${line}`] : [];
  });
}
