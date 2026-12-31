import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fromAny } from "@total-typescript/shoehorn";
import type { AtRule, Container, Rule } from "postcss";

const KEPT = ["display", "opacity", "pointer-events", "transform", "visibility"] as const;
/** The styles a flow knows from the sheet itself. */
export type KeptProperty = (typeof KEPT)[number];
export const isKept = (property: string): property is KeptProperty =>
  KEPT.some((kept) => kept === property);

const STYLES_FILE = /^styles-[a-f0-9]{24}\.json$/;
const STYLE_SOURCE = /\.(?:css|[jt]sx?|mdx?|html)$/;

/**
 * What the real style sheet hides, without a layout: every rule that sets `display` or `visibility`,
 * asked of an element and the parts around it for one window size.
 */
export interface StyleRule {
  /** `@media` and `@container` conditions around the rule, outermost first. */
  conditions: { name: string; params: string }[];
  important: boolean;
  /** Later layers win over earlier ones, and rules outside a layer over both. */
  layer: number;
  order: number;
  property: KeptProperty;
  selector: string;
  value: string;
  weight: number;
}

export interface AppStyles {
  css: string;
  rules: StyleRule[];
}

const KEPT_STYLES = 5;
const LAYERS = ["theme", "base", "components", "utilities"];
const PSEUDO_ELEMENT = /::|:(?:before|after)\b/;

function weightOf(selector: string) {
  const plain = selector.replace(/:where\([^)]*\)/g, "").replace(/\\./g, "x");
  const ids = plain.match(/#[\w-]+/g)?.length ?? 0;
  const classes = plain.match(/\.[\w-]+|\[[^\]]*\]|:(?!is|not|has)[\w-]+/g)?.length ?? 0;
  const tags = plain.match(/(?:^|[\s>+~(,])[a-z][\w-]*/g)?.length ?? 0;
  return ids * 10_000 + classes * 100 + tags;
}

function placeOf(rule: Rule) {
  const conditions: StyleRule["conditions"] = [];
  let layer = LAYERS.length;
  let parent: Container | undefined = fromAny<Container | undefined, unknown>(rule.parent);
  while (parent && parent.type !== "root") {
    if (parent.type === "atrule") {
      const { name, params } = fromAny<AtRule, Container>(parent);
      if (name === "layer") {
        layer = Math.max(LAYERS.indexOf(params.split(".")[0] ?? ""), 0);
      } else {
        conditions.unshift({ name, params });
      }
    }
    parent = fromAny<Container | undefined, unknown>(parent.parent);
  }
  return { conditions, layer };
}

/** Splits a selector list at its own commas, not at those inside brackets. */
function selectorsOf(list: string) {
  const parts: string[] = [];
  let depth = 0;
  let part = "";
  for (let index = 0; index < list.length; index += 1) {
    const letter = list[index] ?? "";
    if (letter === "\\") {
      part += letter + (list[index + 1] ?? "");
      index += 1;
      continue;
    }
    depth += Number("([".includes(letter)) - Number(")]".includes(letter));
    if (letter === "," && depth === 0) {
      parts.push(part.trim());
      part = "";
    } else {
      part += letter;
    }
  }
  return [...parts, part.trim()].filter(Boolean);
}

async function compile(root: string): Promise<AppStyles> {
  const [{ default: postcss }, { default: tailwind }] = await Promise.all([
    import("postcss"),
    import("@tailwindcss/postcss"),
  ]);
  const from = join(root, "src/app/globals.css");
  // Next.js adds the sheet of an area, such as Operations, after the one of the whole app.
  const portal = join(root, "src/app/portal");
  const areas = readdirSync(portal, { encoding: "utf8", recursive: true })
    .filter((file) => file.endsWith(".css") && !file.endsWith(".module.css"))
    .sort()
    .map((file) => join(portal, file));
  const sheet = await postcss([tailwind({ base: root, optimize: { minify: false } })]).process(
    [from, ...areas].map((file) => readFileSync(file, "utf8")).join("\n"),
    { from }
  );
  const rules: StyleRule[] = [];
  sheet.root.walkRules((rule) => {
    rule.each((node) => {
      if (node.type !== "decl") {
        return;
      }
      const { prop } = node;
      if (!isKept(prop)) {
        return;
      }
      for (const selector of selectorsOf(rule.selector)) {
        if (!PSEUDO_ELEMENT.test(selector)) {
          rules.push({
            ...placeOf(rule),
            important: Boolean(node.important),
            order: rules.length,
            property: prop,
            selector,
            value: node.value,
            weight: weightOf(selector),
          });
        }
      }
    });
  });
  return { css: sheet.css, rules };
}

function fingerprint(root: string) {
  const hash = createHash("sha256").update(readFileSync(import.meta.filename));
  hash.update(readFileSync(join(root, "bun.lock")));
  const add = (folder: string) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) {
        add(path);
      } else if (STYLE_SOURCE.test(entry.name)) {
        hash.update(path).update(readFileSync(path));
      }
    }
  };
  add(join(root, "src"));
  return hash.digest("hex").slice(0, 24);
}

/** Each state of the source leaves a file. The last few are enough to go back and forth between. */
function dropOldStyles(folder: string) {
  const files = readdirSync(folder)
    .filter((name) => STYLES_FILE.test(name))
    .map((name) => ({ at: statSync(join(folder, name)).mtimeMs, name }))
    .sort((one, other) => other.at - one.at);
  for (const { name } of files.slice(KEPT_STYLES)) {
    rmSync(join(folder, name), { force: true });
  }
}

/** Compiles the app's own style sheet once for each state of the source, and returns the file. */
export async function prepareStyles(root: string) {
  const folder = join(root, ".scratch/flows");
  const path = join(folder, `styles-${fingerprint(root)}.json`);
  if (!existsSync(path)) {
    const styles = await compile(root);
    if (styles.rules.length < 50) {
      throw new Error(
        `Only ${styles.rules.length} rules of the style sheet hide or show something`
      );
    }
    mkdirSync(folder, { recursive: true });
    const draft = `${path}.${process.pid}`;
    writeFileSync(draft, JSON.stringify(styles));
    renameSync(draft, path);
    dropOldStyles(folder);
  }
  return path;
}
