import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Glob } from "bun";
import {
  findStripesInCss,
  judgeSuspects,
  readClasses,
  readSuspects,
} from "../../test-helpers/sideStripes";

/**
 * No coloured bar down one side of a box, row or quotation on a page visitors or customers see. The
 * owner had these taken out: they are the clearest sign of a page nobody designed. Mark the thing
 * with its place, type, space or a full background instead. The Staff Workspace is outside this.
 * `test-helpers/sideStripes.ts` says how a stripe is found and what the check cannot see.
 */
const root = resolve(import.meta.dir, "../..");
const OUTSIDE = /\.(?:test|spec)\.|(?:^|\/)portal\//;
const VARIANTS = /^@custom-variant [^;]+;$/gm;
const read = (file: string) => readFileSync(resolve(root, file), "utf8");
const files = [...new Glob("src/**/*.{js,jsx,ts,tsx,css}").scanSync(root)]
  .filter((file) => !OUTSIDE.test(file))
  .sort((a, b) => a.localeCompare(b));

async function findStripes(sources: { file: string; source: string }[]) {
  const scripts = sources
    .filter(({ file }) => !file.endsWith(".css"))
    .map(({ file, source }) => ({ file, suspects: readSuspects(source, file) }));
  const classes = await readClasses(
    scripts.flatMap(({ suspects }) => suspects.flatMap((suspect) => suspect.classes)),
    read("src/app/globals.css").match(VARIANTS)?.join("\n")
  );
  return [
    ...sources
      .filter(({ file }) => file.endsWith(".css"))
      .flatMap(({ file, source }) => findStripesInCss(source).map((found) => `${file}  ${found}`)),
    ...scripts.flatMap(({ file, suspects }) =>
      judgeSuspects(suspects, classes).map((found) => `${file}  ${found}`)
    ),
  ];
}

const STRIPES = [
  '<p className="border-l-2 border-orange-500" />',
  '<p className="md:border-l-4" />',
  '<p className="border-l-[length:3px]" />',
  '<p className="border-l-(length:--bar)" />',
  '<p className="border-transparent border-s-[3px] border-s-[#F08325]" />',
  '<p className="border-l-4"><i className="border-dashed" /></p>',
  '<p className="[border-left:3px_solid_orange]" />',
  '<p style={{ borderLeft: "3px solid orange" }} />',
  '<p style={{ borderLeftWidth: 3, borderStyle: "solid" }} />',
  '<p style={{ borderWidth: "0 0 0 3px" }} />',
  '<p style={{ boxShadow: "inset 3px 0 0 orange" }} />',
  '<i className="absolute inset-y-0 left-0 w-2 bg-orange-500" />',
  '<i className="absolute inset-y-0 left-0 w-[0.25rem]" />',
  '<i className="absolute inset-0 right-auto w-1" />',
  '<i className="absolute inset-y-2 left-2 w-1" />',
  '<i className="absolute inset-y-0 -left-px w-1" />',
  '<i className={cn(\n  "absolute inset-y-0 left-0",\n  "w-1 bg-orange-500"\n)} />',
  '<i className="w-1 shrink-0 self-stretch bg-orange-500" />',
  '<p className="before:absolute before:inset-y-3 before:start-0 before:w-[3px]" />',
  '<p className="shadow-[inset_3px_0_0_rgba(234,88,12,0.45)]" />',
  '<p className="shadow-[inset_0.2rem_0_orange]" />',
  '<p className="inset-shadow-[3px_0_0_orange]" />',
  '<p className="bg-[linear-gradient(to_right,orange_4px,transparent_4px)]" />',
  'export const card = "border-l-4 border-orange-500";',
];
const CSS_STRIPES = [
  ".a { border-left: thick solid orange; }",
  ".a { border-left: var(--bar) solid orange; }",
  ".a { border-inline-start: 0.25rem solid orange; }",
  ".a { border-style: solid; border-width: 0 0 0 3px; }",
  ".a {\n  box-shadow:\n    0 1px 2px black,\n    inset 3px 0 0 orange;\n}",
  ".a::before {\n  position: absolute;\n  inset-block: 0;\n  left: 0;\n  width: 3px;\n}",
];
const FINE = [
  '<p className="border-white/10 border-l" />',
  '<p className="border-2 border-l-0" />',
  '<p className="border-x-2 border-orange-500" />',
  '<p className="w-0 border-white/45 border-l-2 border-dashed" />',
  '<i className="absolute top-2 right-0 h-2 w-2 rounded-full bg-red-500" />',
  '<i className="absolute top-0 left-0 h-px w-2" />',
  '<p style={{ borderLeft: "10px solid transparent" }} />',
  "// the old border-l-2 mark is gone",
];
const CSS_FINE = [
  ".a { border-left: 1px solid var(--color-brand-border); }",
  ".a { border-left: 0px solid; }",
  ".tip { border-left: 6px solid transparent; }",
  ".a { box-shadow: inset 0 0 0 2px orange; }",
  ".spine { position: absolute; inset-block: 0; left: 50%; width: 2px; }",
];

describe("Coloured side stripes", () => {
  test("no public or customer page has one", async () => {
    expect(files.length).toBeGreaterThan(200);
    const sources = files.map((file) => ({ file, source: read(file) }));
    expect(await findStripes(sources)).toEqual([]);
  });

  test.each(STRIPES)("catches %s", async (source) => {
    expect(await findStripes([{ file: "a.tsx", source }])).toHaveLength(1);
  });

  test.each(CSS_STRIPES)("catches %s", async (source) => {
    expect(await findStripes([{ file: "a.css", source }])).toHaveLength(1);
  });

  test.each(FINE)("leaves %s alone", async (source) => {
    expect(await findStripes([{ file: "a.tsx", source }])).toEqual([]);
  });

  test.each(CSS_FINE)("leaves %s alone", async (source) => {
    expect(await findStripes([{ file: "a.css", source }])).toEqual([]);
  });
});
