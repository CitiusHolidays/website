import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import postcss, { type Node, type Rule } from "postcss";
import { compile } from "tailwindcss";
import ts from "typescript";

/**
 * Finds a coloured bar down one side of a box, by what the CSS does and not by how it is written.
 * Class names go through Tailwind itself, stylesheets through PostCSS and inline styles through
 * the TypeScript parser. All three end as plain declarations for one box, and one set of rules
 * judges those.
 *
 * A box holds a stripe when one of these is true:
 * - its left or right border is thicker than its other three, and is neither transparent nor dashed
 * - an inset shadow, or a hard gradient stop, paints a band along its left or right edge
 * - it is itself a bar: 1.5 to 10px wide, as tall as its parent, at the side edge or in the row
 *
 * What it cannot see:
 * - classes for one element kept apart in two constants, or handed over through a prop
 * - a bar made of its own element with a fixed height, a flex-grow or a scale
 * - a picture, an SVG or a canvas that draws the bar, and `border-image`
 * - a width held in a variable, unless it is a border on one side (that counts as thick)
 * - styles set by a script, sent by the server or read from the blog's own content
 */

type Declarations = Map<string, string>;
/** One declaration, with the pseudo-element it paints and the variant or state it needs. */
interface Styled {
  property: string;
  pseudo: string;
  state: string;
  value: string;
}

const MIN_STRIPE = 1.5;
const MAX_BAR = 10;
const EDGE = 12;
const PSEUDO = /::?(before|after)\b/;
const LENGTH = /^(-?[\d.]+)(px|rem|em)?$/;
const CALC_SPACING = /^calc\(var\(--spacing\) \* (-?[\d.]+)\)$/;
const NAMED_WIDTHS = new Map([
  ["medium", 3],
  ["thick", 5],
  ["thin", 1],
]);
const BORDER_STYLES = /^(none|hidden|solid|dashed|dotted|double|groove|ridge|inset|outset)$/;
const HARD_STOP =
  /linear-gradient\(\s*(?:to (?:right|left)|90deg|270deg)\s*,[^,]*?\s([\d.]+(?:px|rem))\s*,\s*[^,]*?\s\1/;
const CAMEL_HUMP = /[A-Z]/g;
const SPACES = /\s+/;

/** Splits on a separator, but not inside brackets. */
function split(value: string, separator: "," | " ") {
  const parts: string[] = [];
  let depth = 0;
  let part = "";
  for (const letter of value.trim()) {
    depth += Number(letter === "(") - Number(letter === ")");
    if (depth === 0 && (letter === separator || (separator === " " && letter.trim() === ""))) {
      parts.push(part);
      part = "";
    } else {
      part += letter;
    }
  }
  return [...parts, part].map((text) => text.trim()).filter(Boolean);
}

/** Pixels, or null when the value is not a plain length. */
function pixels(value: string | undefined): number | null {
  const text = value?.trim() ?? "";
  const named = NAMED_WIDTHS.get(text);
  if (named) {
    return named;
  }
  if (text === "var(--spacing)") {
    return 4;
  }
  const spacing = CALC_SPACING.exec(text);
  if (spacing) {
    return Number(spacing[1]) * 4;
  }
  const match = LENGTH.exec(text);
  if (!match || (!match[2] && Number(match[1]) !== 0)) {
    return null;
  }
  return Number(match[1]) * (match[2] === "px" || !match[2] ? 1 : 16);
}

const SIDES = ["top", "right", "bottom", "left"] as const;
type Side = (typeof SIDES)[number];
/** The sides a border property names; a property that names none means all four. */
const NAMED_SIDES = new Map<string | undefined, readonly Side[]>([
  ...SIDES.map((side): [string, Side[]] => [side, [side]]),
  ["block", ["top", "bottom"]],
  ["block-end", ["bottom"]],
  ["block-start", ["top"]],
  ["inline", ["left", "right"]],
  ["inline-end", ["right"]],
  ["inline-start", ["left"]],
]);
const BORDER_PROPERTY =
  /^border(?:-(top|right|bottom|left|inline|inline-start|inline-end|block|block-start|block-end))?(?:-(width|style|color))?$/;

interface Edge {
  color: string;
  style: string;
  width: number;
}

/** Reads one part of a border shorthand into an edge. A variable width counts as thick. */
function readBorder(edge: Edge, value: string, kind: string | undefined) {
  if (kind === "color") {
    edge.color = value;
  } else if (kind === "style") {
    edge.style = value;
  } else if (kind === "width") {
    edge.width = pixels(value) ?? (value.startsWith("var(") ? MIN_STRIPE * 2 : 0);
  } else {
    let isWidthKnown = false;
    for (const part of split(value, " ")) {
      const width = pixels(part);
      if (BORDER_STYLES.test(part)) {
        edge.style = part;
      } else if (width === null && (isWidthKnown || !part.startsWith("var("))) {
        edge.color = part;
      } else {
        edge.width = width ?? MIN_STRIPE * 2;
        isWidthKnown = true;
      }
    }
  }
}

function hasSideBorder(box: Declarations) {
  const edge = (): Edge => ({ color: "", style: "", width: 0 });
  const edges = { bottom: edge(), left: edge(), right: edge(), top: edge() };
  for (const [property, value] of box) {
    const match = BORDER_PROPERTY.exec(property);
    if (match) {
      const [, where, kind] = match;
      const sides = NAMED_SIDES.get(where) ?? SIDES;
      // border-width: 0 0 0 3px names the four sides in turn.
      const four = !where && kind ? split(value, " ") : [value];
      for (const side of sides) {
        const turn = SIDES.indexOf(side);
        readBorder(edges[side], four[turn] ?? four[turn - 2] ?? four[0] ?? value, kind);
      }
    }
  }
  const dashed = box.get("--tw-border-style");
  const thickness = (side: Side) => {
    const { color, style, width } = edges[side];
    const isDrawn = !["none", "hidden", "dashed", "dotted"].includes(
      style.startsWith("var(") ? (dashed ?? "solid") : style
    );
    return isDrawn && color !== "transparent" ? width : 0;
  };
  const thickest = Math.max(thickness("left"), thickness("right"));
  const others = [
    Math.min(thickness("left"), thickness("right")),
    thickness("top"),
    thickness("bottom"),
  ];
  return thickest >= MIN_STRIPE && others.every((other) => thickest > other);
}

function hasSideShadow(box: Declarations) {
  return ["box-shadow", "--tw-shadow", "--tw-inset-shadow"].some((property) =>
    split(box.get(property) ?? "", ",").some((shadow) => {
      const parts = split(shadow, " ");
      const [x, y, blur = 0] = parts.map(pixels).filter((length) => length !== null);
      return parts.includes("inset") && Math.abs(x ?? 0) >= MIN_STRIPE && y === 0 && blur === 0;
    })
  );
}

function hasSideGradient(box: Declarations) {
  return ["background", "background-image"].some((property) => {
    const stop = HARD_STOP.exec(box.get(property) ?? "");
    const width = pixels(stop?.[1]);
    return width !== null && width >= MIN_STRIPE && width <= MAX_BAR;
  });
}

function isBar(box: Declarations) {
  const width = pixels(box.get("width") ?? box.get("inline-size"));
  if (width === null || width < MIN_STRIPE || width > MAX_BAR) {
    return false;
  }
  const height = box.get("height") ?? box.get("block-size");
  const isFull = height === "100%";
  if (box.get("position") !== "absolute" && box.get("position") !== "fixed") {
    return isFull || (box.get("align-self") === "stretch" && !height);
  }
  const inset = split(box.get("inset") ?? "", " ");
  const at = (...names: string[]) => {
    const name = names.find((candidate) => box.has(candidate));
    return pixels(name ? split(box.get(name) ?? "", " ")[0] : inset[0]);
  };
  const spans =
    at("top", "inset-block-start", "inset-block") !== null &&
    at("bottom", "inset-block-end", "inset-block") !== null &&
    !height;
  const sides = [
    at("left", "inset-inline-start", "inset-inline"),
    at("right", "inset-inline-end", "inset-inline"),
  ];
  return (isFull || spans) && sides.some((side) => side !== null && Math.abs(side) <= EDGE);
}

const RULES: [name: string, holds: (box: Declarations) => boolean][] = [
  ["border on one side", hasSideBorder],
  ["shadow along one side", hasSideShadow],
  ["gradient band along one side", hasSideGradient],
  ["bar at the side", isBar],
];

/** Judges a box at rest, then again in each state, its pseudo-elements apart from itself. */
function judge(styles: Styled[]) {
  const found = new Set<string>();
  for (const pseudo of new Set(styles.map((style) => style.pseudo))) {
    const own = styles.filter((style) => style.pseudo === pseudo);
    for (const state of new Set(["", ...own.map((style) => style.state)])) {
      const box: Declarations = new Map();
      for (const style of own.filter((candidate) => ["", state].includes(candidate.state))) {
        // Set again, so the map keeps the order the browser applies them in.
        box.delete(style.property);
        box.set(style.property, style.value);
      }
      for (const [name, holds] of RULES) {
        if (holds(box)) {
          found.add(name);
        }
      }
    }
  }
  return [...found];
}

/** A rule's own declarations, with its pseudo-element and the conditions it sits under. */
function readRule(rule: Rule, selfState = ""): Styled[] {
  const conditions: string[] = [];
  let parent: Node | undefined = rule.parent;
  while (parent) {
    if (parent instanceof postcss.AtRule) {
      conditions.push(`@${parent.name} ${parent.params}`);
    } else if (parent instanceof postcss.Rule) {
      conditions.push(parent.selector);
    }
    ({ parent } = parent);
  }
  const pseudo = PSEUDO.exec(rule.selector)?.[1] ?? "";
  const state = [...conditions, selfState].filter(Boolean).join(" ");
  return rule.nodes.flatMap((node) =>
    node.type === "decl" ? [{ property: node.prop, pseudo, state, value: node.value }] : []
  );
}

/** Stripes in one stylesheet. Rules for the same selector are read together. */
export function findStripesInCss(css: string) {
  const bySelector = new Map<string, Styled[]>();
  postcss.parse(css).walkRules((rule) => {
    bySelector.set(rule.selector, [...(bySelector.get(rule.selector) ?? []), ...readRule(rule)]);
  });
  return [...bySelector].flatMap(([selector, styles]) =>
    judge(styles).map((name) => `${name}: ${selector}`)
  );
}

interface Suspect {
  classes: string[];
  label: string;
  styles: Styled[];
}

const CLASS_PROPERTY = /class(?:Name)?$/i;
const UNKNOWN = "var(--unknown)";

/** The words inside an expression: plain strings, template parts and both sides of a condition. */
function textsIn(node: ts.Node): string[] {
  if (ts.isStringLiteralLike(node)) {
    return [node.text];
  }
  if (ts.isTemplateExpression(node)) {
    return [
      node.head.text,
      ...node.templateSpans.flatMap((span) => [...textsIn(span.expression), span.literal.text]),
    ];
  }
  const texts: string[] = [];
  ts.forEachChild(node, (child) => {
    texts.push(...textsIn(child));
  });
  return texts;
}

function styleValue(node: ts.Expression) {
  if (ts.isNumericLiteral(node)) {
    return node.text === "0" ? "0" : `${node.text}px`;
  }
  if (ts.isStringLiteralLike(node)) {
    return node.text;
  }
  if (ts.isTemplateExpression(node)) {
    return node.head.text + node.templateSpans.map((span) => UNKNOWN + span.literal.text).join("");
  }
  return null;
}

/** Everything in a script that could dress one box: a className, a loose string, a style object. */
export function readSuspects(source: string, file = "file.tsx"): Suspect[] {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const suspects: Suspect[] = [];
  const addClasses = (node: ts.Node) => {
    const classes = textsIn(node).join(" ").split(SPACES).filter(Boolean);
    suspects.push({ classes, label: node.getText(tree).slice(0, 140), styles: [] });
  };
  const visit = (node: ts.Node) => {
    if (ts.isJsxAttribute(node) && CLASS_PROPERTY.test(node.name.getText(tree))) {
      addClasses(node);
      return;
    }
    if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) {
      addClasses(node);
      return;
    }
    if (ts.isObjectLiteralExpression(node)) {
      const styles = node.properties.flatMap((property) => {
        const value = ts.isPropertyAssignment(property) ? styleValue(property.initializer) : null;
        const name = property.name?.getText(tree).replaceAll(/["']/g, "") ?? "";
        return value === null
          ? []
          : [
              {
                property: name.replaceAll(CAMEL_HUMP, (letter) => `-${letter.toLowerCase()}`),
                pseudo: "",
                state: "",
                value,
              },
            ];
      });
      suspects.push({ classes: [], label: node.getText(tree).slice(0, 140), styles });
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return suspects;
}

const THEME = readFileSync(
  resolve(import.meta.dir, "../node_modules/tailwindcss/theme.css"),
  "utf8"
);
const FIRST_CLASS = /^\.((?:\\3\d |\\.|[\w-])+)(.*)$/s;

/** What Tailwind makes of each class, in the order the browser applies them. */
export async function readClasses(classes: Iterable<string>, variants = "") {
  const compiler = await compile(`${THEME}\n${variants}\n@tailwind utilities;`);
  const found = new Map<string, { order: number; styles: Styled[] }>();
  let order = 0;
  postcss.parse(compiler.build([...new Set(classes)])).walkRules((rule) => {
    const [, escaped, rest] = FIRST_CLASS.exec(rule.selector) ?? [];
    if (escaped) {
      const name = escaped.replaceAll(/\\3(\d) |\\(.)/g, "$1$2");
      const styles = readRule(rule, rest?.replace(PSEUDO, ""));
      order += 1;
      found.set(name, { order, styles: [...(found.get(name)?.styles ?? []), ...styles] });
    }
  });
  return found;
}

/** Stripes among the suspects of one script. */
export function judgeSuspects(
  suspects: Suspect[],
  classStyles: Awaited<ReturnType<typeof readClasses>>
) {
  return suspects.flatMap(({ classes, label, styles }) => {
    const dressed = classes
      .flatMap((name) => classStyles.get(name) ?? [])
      .sort((a, b) => a.order - b.order)
      .flatMap((entry) => entry.styles);
    return judge([...dressed, ...styles]).map((name) => `${name}: ${label}`);
  });
}
