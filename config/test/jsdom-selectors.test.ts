import { expect, test } from "bun:test";
import { createRequire } from "node:module";
import { JSDOM } from "jsdom";
import { forRandomCases, type RandomCase } from "../../test-helpers/randomCases";

/**
 * patches/jsdom answers plain selectors itself and leaves the rest to jsdom's own engine. Its answers, and the errors
 * for a selector that is wrong, have to be the engine's. This compares the two on random pages and selectors.
 */
const load = createRequire(createRequire(import.meta.url).resolve("jsdom"));
const { DOMSelector } = load("@asamuzakjp/dom-selector");
const idlUtils = load("./generated/idl/utils.js");
const { FastDOMSelector } = load("./jsdom/living/helpers/fast-selector.js");

const TAGS =
  "input fieldset option bdi div p a button span ul li svg rect tr table custom-el".split(" ");
const ATTRIBUTES =
  "dir disabled id class data-x data-state aria-label role href title name viewBox tabindex type hidden".split(
    " "
  );
const VALUES = [
  "a",
  "b",
  "ab",
  "a b",
  "b  a",
  "A",
  "",
  "a-b",
  "open",
  "x\ty",
  " a",
  "button",
  "TEXT",
  "ltr",
];
const PLAIN = [".a", ".b", ".ab", ".a-b", ".A", "#a", "#b", "#A"];
const STATES = [
  ":first-child",
  ":link",
  ":visited",
  ":focus-visible",
  ":active",
  ":modal",
  ":popover-open",
  '[class$=" b"]',
  ":disabled",
  ":dir(ltr)",
  ":empty",
  ":not(.a)",
  ":not([role])",
  ":not(:link)",
  ":not( p , a )",
  ":not(div .a, [type=button i])",
  ":is(.a, #b > p, [role])",
  ":is(:disabled, a)",
  ':where(a, button):not([title="A" i])',
  "[type=text i]",
  "[dir=LTR]",
  "[class~=A i]",
];
const OPERATORS = ["=", "^=", "$=", "*=", "~=", "|="];
const OPERANDS = ['"a"', "'a b'", "b", '"open"', '""', '"b  a"', '"a-b"', "button", '"TEXT"'];
const SVG = "http://www.w3.org/2000/svg";

function fill(random: RandomCase, parent: Element, depth: number) {
  const document = parent.ownerDocument;
  for (let count = random.int(1, 4); count > 0; count -= 1) {
    const tag = random.pick(TAGS);
    const isDrawing = tag === "svg" || tag === "rect";
    const element = isDrawing ? document.createElementNS(SVG, tag) : document.createElement(tag);
    for (let tries = random.int(0, 3); tries > 0; tries -= 1) {
      element.setAttribute(random.pick(ATTRIBUTES), random.pick(VALUES));
    }
    parent.append(element);
    if (depth < 4 && !random.chance(3)) {
      fill(random, element, depth + 1);
    }
  }
}

function attributeSelector(random: RandomCase) {
  const name = random.pick(ATTRIBUTES);
  return random.chance(2)
    ? `[${name}]`
    : `[${name}${random.pick(OPERATORS)}${random.pick(OPERANDS)}]`;
}

function compound(random: RandomCase) {
  const tag = random.chance(2) ? random.pick([...TAGS, "*", "DIV"]) : "";
  const parts = Array.from({ length: random.int(tag ? 0 : 1, 2) }, () =>
    random.pick([random.pick(PLAIN), random.pick(STATES), attributeSelector(random)])
  );
  return tag + parts.join("");
}

/** Every plain form on its own. A wrong comparison shows in these, since each finds something somewhere. */
const SINGLE = [
  ...PLAIN,
  ...STATES,
  ...ATTRIBUTES.map((name) => `[${name}]`),
  ...["class", "data-x", "type"].flatMap((name) =>
    OPERATORS.flatMap((operator) => OPERANDS.map((operand) => `[${name}${operator}${operand}]`))
  ),
  ...[" ", " > ", " + ", " ~ ", ", "].flatMap((between) =>
    ["div", "p", ".a", "[class]", "*"].flatMap((left) =>
      ["a", "li", ".b", "*"].map((right) => left + between + right)
    )
  ),
];

function combined(random: RandomCase): string {
  let text = compound(random);
  for (let steps = random.int(0, 2); steps > 0; steps -= 1) {
    text += random.pick([" ", " > ", ">", " + ", "~ "]) + compound(random);
  }
  if (random.chance(4)) {
    return `${text}, ${compound(random)}`;
  }
  return random.chance(20) ? text + random.pick([">", "[", "..a", " ,", "]"]) : text;
}

const METHODS = ["querySelectorAll", "querySelector", "matches", "closest"] as const;

const PAGES = 12;
const COMBINED_EACH = 25;

test("jsdom's quick path gives the answers and errors of its selector engine", async () => {
  let asked = 0;
  let found = 0;
  let errors = 0;
  await forRandomCases(PAGES, (random) => {
    const doctype = random.chance(4) ? "" : "<!doctype html>";
    const { window } = new JSDOM(`${doctype}<html><body></body></html>`);
    const { document } = window;
    fill(random, document.body, 0);
    fill(random, document.body, 0);
    if (random.chance(4)) {
      // One prefixed name sends every search of the page to the engine, so most pages go without.
      const { lastElementChild } = document.body;
      lastElementChild?.setAttributeNS("http://www.w3.org/1999/xlink", "xlink:href", "a");
    }
    const page = idlUtils.implForWrapper(document);
    const engine = new DOMSelector(window, page, { idlUtils });
    const quick = new FastDOMSelector(new DOMSelector(window, page, { idlUtils }), idlUtils);
    const elements = [...document.querySelectorAll("*")];
    const compare = (text: string, methods: readonly (typeof METHODS)[number][]) => {
      const element = idlUtils.implForWrapper(random.pick(elements));
      const root = random.chance(4) ? element : page;
      for (const method of methods) {
        const node = method.startsWith("query") ? root : element;
        const ask = (side: typeof engine) => {
          try {
            const answer = side[method](text, node);
            return Array.isArray(answer) ? answer : [answer];
          } catch (error) {
            errors += 1;
            return [String(error)];
          }
        };
        const expected = ask(engine);
        const actual = ask(quick);
        asked += 1;
        found += expected[0] ? 1 : 0;
        if (
          actual.length !== expected.length ||
          actual.some((item: Element, index: number) => item !== expected[index])
        ) {
          throw new Error(`${method} of ${text} has another answer`);
        }
      }
    };
    for (const text of SINGLE) {
      compare(text, ["querySelectorAll", "closest"]);
    }
    for (let count = 0; count < COMBINED_EACH; count += 1) {
      compare(combined(random), METHODS);
    }
    window.close();
  });
  expect(asked).toBe(PAGES * (SINGLE.length * 2 + COMBINED_EACH * METHODS.length));
  // Many had an answer, and some were wrong on purpose.
  expect(found).toBeGreaterThan(asked / 5);
  expect(errors).toBeGreaterThan(0);
}, 60_000);
