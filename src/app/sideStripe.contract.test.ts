import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Glob } from "bun";

/**
 * No coloured bar down one side of a box, row or quotation on a page visitors or customers see. The
 * owner had these taken out: they are the clearest sign of a page nobody designed. Mark the thing
 * with its place, type, space or a full background instead. The Staff Workspace is outside this.
 */
const root = resolve(import.meta.dir, "../..");
const OUTSIDE = /\.(?:test|spec)\.|(?:^|\/)portal\//;
const SOURCES = [...new Glob("src/{app,components}/**/*.{js,jsx,ts,tsx,css}").scanSync(root)]
  .filter((file) => !OUTSIDE.test(file))
  .toSorted((a, b) => a.localeCompare(b));

/** One line of source holds a stripe when it matches every pattern of one of these. */
const STRIPES: { name: string; patterns: RegExp[] }[] = [
  {
    // border-l-2 and border-s-[3px]. A 1px divider (border-l) is fine.
    name: "one-sided border",
    patterns: [
      /(?<![\w-])border-(?:[lrsex])-(?:[2-9]|\d{2,}|\[(?!1px)[\d.]+(?:px|rem|em)\])(?![\w-])/,
    ],
  },
  {
    // absolute inset-y-0 left-0 w-1, on an element or on its before or after
    name: "bar laid on the edge",
    patterns: [
      /(?<![\w-])absolute(?![\w-])/,
      /(?<![\w-])(?:left|right|start|end)-(?:0|px)(?![\w-])/,
      /(?<![\w-])w-(?:0\.5|1|1\.5|2|2\.5|\[[\d.]+px\])(?![\w-])/,
      /(?<![\w-])(?:inset-y|top|h)-/,
    ],
  },
  {
    name: "inset shadow on one side",
    patterns: [/shadow-\[inset_-?[1-9][\d.]*(?:px|rem)_0(?:px)?_0/],
  },
  {
    name: "one-sided border in CSS",
    patterns: [
      /border-(?:left|right|inline|inline-start|inline-end)(?:-width)?:\s*(?!1px)[\d.]+(?:px|rem|em)/,
    ],
  },
  {
    name: "one-sided border in a style object",
    patterns: [/border(?:Left|Right|InlineStart|InlineEnd)(?:Width)?:\s*["'`]?(?!1px|0)[\d.]+/],
  },
  {
    name: "inset shadow on one side in CSS",
    patterns: [/box-shadow:[^;]*inset\s+-?[1-9][\d.]*(?:px|rem)\s+0(?:px)?\s+0/],
  },
];

/** Every stripe in one file, as "name: the line". A dashed line is a drawn route, not a stripe. */
function findStripes(source: string) {
  return source
    .split("\n")
    .filter((line) => !line.includes("border-dashed"))
    .flatMap((line) =>
      STRIPES.filter(({ patterns }) => patterns.every((pattern) => pattern.test(line))).map(
        ({ name }) => `${name}: ${line.trim()}`
      )
    );
}

describe("Coloured side stripes", () => {
  test("no public or customer page has one", () => {
    expect(SOURCES.length).toBeGreaterThan(200);
    const found = SOURCES.flatMap((file) =>
      findStripes(readFileSync(resolve(root, file), "utf8")).map((stripe) => `${file}  ${stripe}`)
    );
    expect(found).toEqual([]);
  });

  test.each([
    '<p className="border-gray-300 border-l-2 py-1 pl-4">',
    '"min-h-11 border-transparent border-s-[3px] py-2"',
    '<span className="absolute inset-y-0 left-0 w-2 bg-citius-orange" />',
    '<span className="absolute top-4 bottom-4 left-0 w-1 rounded-r-full" />',
    '"before:absolute before:inset-y-3 before:start-0 before:w-[3px]"',
    '"rounded-lg shadow-[inset_3px_0_0_rgba(234,88,12,0.45)]"',
    "  border-left: 3px solid var(--color-public-orange-ink);",
    "  box-shadow: inset 4px 0 0 orange;",
    'style={{ borderLeft: "4px solid orange" }}',
  ])("catches %s", (line) => {
    expect(findStripes(line)).not.toEqual([]);
  });

  test.each([
    '<div className="border-white/10 border-l bg-public-night">',
    '<span className="w-0 border-white/45 border-l-2 border-dashed" />',
    "  border-left: 1px solid var(--color-brand-border);",
    '<div className="border-2 border-public-ink rounded-lg">',
  ])("leaves %s alone", (line) => {
    expect(findStripes(line)).toEqual([]);
  });
});
