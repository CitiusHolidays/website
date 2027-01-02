import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";

const PORTAL = import.meta.dir;
const SRC = join(PORTAL, "../..");
const ROOTS = [PORTAL, join(SRC, "app/portal")];

/** The only files that may draw a window of their own. Everything else goes in `PortalPanel`. */
const WINDOWS = {
  "components/portal/document-preview/DocumentPreviewHost.tsx": "the full-screen file preview",
  "components/portal/PortalCommandPalette.js": "quick search",
  "components/portal/PortalConfirmDialog.js": "the yes or no box",
  "components/portal/PortalPanel.tsx": "the side panel",
  "components/portal/record/RecordDrawer.tsx": "the side panel, for a record",
  "components/portal/shell/PortalMenuSheet.tsx": "the phone menu",
  "components/ui/application-dialog.tsx": "the frame the windows above are made with",
};

/** What else lies over the page, and why it is no window: nobody fills anything in there. */
const OVER_THE_PAGE = {
  "components/portal/PortalActionMenu.tsx": "a menu",
  "components/portal/PortalContentPanel.tsx": "the edge of the page",
  "components/portal/PortalLoadingShell.tsx": "the sidebar and bottom bar while they load",
  "components/portal/PortalPopover.tsx": "a list beside its button",
  "components/portal/shell/PortalBottomBar.tsx": "the bottom bar of a phone",
  "components/portal/shell/PortalSidebar.tsx": "the sidebar",
  "components/portal/usePortalOverlayFrame.js": "where quick search stands",
};
/** What is filled in beside its button. It changes what a list shows, and no record. */
const FILLED_IN_BESIDE = {
  "components/portal/dashboard/DashboardPeriodControls.js": "the days a dashboard counts",
  "components/portal/PortalFilterMenu.js": "the filters of a list",
};

const COMMENTS = /\/\*[\s\S]*?\*\/|(?<=^|\s)\/\/.*$/gm;
/** An `export … from` hands a frame on under another name, so it counts as well. */
const IMPORTS = /(?:import|export)\s+(?!type\b)([^;]*?)\s+from\s+["']([^"']+)["']/g;
const LOADED_LATER = /import\s*\(\s*["']([^"']+)["']/g;
const LOADS = /(?:from\s*|import\s*\(\s*|import\s+)["']([^"']+)["']/g;
const FRAMES_FROM = /(?:application-dialog|foundation\/base|^@base-ui)/;
/** Packages that draw windows, menus and lists. The app has one, behind `foundation/base`. */
const OTHER_FRAMES =
  /^(?:@radix-ui|radix-ui|@headlessui|@ark-ui|@chakra-ui|@mui|@floating-ui|@react-aria|react-aria|react-modal|vaul|sweetalert|antd)/;
const PACKAGE_DOOR = "components/ui/foundation/base.ts";
/** The frames themselves, whatever they are called afterwards. A title or close button draws nothing. */
const FRAME_NAME = /^(?:Controlled(?:Alert)?Dialog|AlertDialog|Dialog|Drawer)\b/;
const FRAME_MODULE = /\/(?:alert-dialog|dialog|drawer)$/;
const LISTED = /\{([\s\S]*)\}/;
/** Between two class names. A selector such as `.portal-menu-sheet` is no class name. */
const BETWEEN_CLASSES = /\s+|^["'`]|["'`]$/;
const TEXT = /`[^`]*`|"[^"\n]*"|'[^'\n]*'/g;
const COVERS_SCREEN = /(?<![\w-])fixed(?![\w-])/;
const IN_THE_MIDDLE =
  /(?<![\w-])(?:place-items-center|place-content-center|(?:left|start)-1\/2|inset-x-1\/2|m-auto|(?:items|justify)-center)(?![\w-])/;
const BY_HAND = [
  /<(?:m\.|motion\.)?dialog[\s>]/,
  /(?<!\[)\brole(?:=\{?|:\s*)["'](?:alert)?dialog["']/,
  /\.showModal\(/,
  /(?<!\[)\baria-modal\b/,
  /\bpopover=/i,
  /\bwindow\.prompt\(/,
];
const FIXED = /\bposition:\s*["']fixed["']/;
/** The same in the stylesheet, by its class name. */
const FIXED_RULE = /\.([\w-]+)\s*\{[^{}]*?\bposition:\s*fixed\b/g;
const POPOVER =
  /from\s+["'][^"']*\/PortalPopover["']|\bPopover\b[^;]*from\s+["'][^"']*foundation\/base["']/;
/** Somewhere to write, or a whole form. A box to tick or a list to choose from is none. */
const FILLED_IN =
  /<(?:form|Portal(?:Modal)?Form|Input|StaffInput|Textarea|StaffTextarea|PortalDateInput|FullDateInput|PortalDateRangeFilter|textarea|input)\b|\bcontentEditable\b/;
const IN_A_PANEL = /from\s+["'][^"']*\/(?:PortalPanel|SidePanelForm)["']/;
const WORD = /\w+/g;
const UI_KIT = /^components\/ui\//;
const RECORD_DRAWER = /["'][^"']*\/RecordDrawer["']/;
const KEYBOARD_RULE =
  /@media \(width < 1024px\) \{\s*\.portal-record-drawer \{\s*bottom: var\(--portal-panel-keyboard, 0\);/;
const CODE_FILE = /\.(?:jsx?|tsx?)$/;
const TEST_FILE = /\.test\.(?:jsx?|tsx?)$/;

function importsAFrame(source: string) {
  const later = [...source.matchAll(LOADED_LATER)].map(([, from]) => from);
  if (later.some((from) => FRAMES_FROM.test(from) || OTHER_FRAMES.test(from))) {
    return true;
  }
  return [...source.matchAll(IMPORTS)].some(([, names, from]) => {
    if (OTHER_FRAMES.test(from)) {
      return true;
    }
    if (!FRAMES_FROM.test(from)) {
      return false;
    }
    const listed = names.match(LISTED)?.[1];
    // A default or `* as` import hands over every frame in it.
    return listed === undefined
      ? true
      : FRAME_MODULE.test(from) || listed.split(",").some((name) => FRAME_NAME.test(name.trim()));
  });
}

/** A box laid over the whole page and centred with classes, all in one class list. */
const centresABox = (source: string) =>
  (source.match(TEXT) ?? []).some((text) => COVERS_SCREEN.test(text) && IN_THE_MIDDLE.test(text));

const fixedClasses = new Set(
  [...readFileSync(join(SRC, "app/globals.css"), "utf8").matchAll(FIXED_RULE)].map(
    ([, name]) => name
  )
);
/**
 * Lays something over the page, whatever its other classes are and wherever they stand: a box needs
 * that first. One class list can be put together from pieces, so its middle is not always seen.
 */
const laysOverThePage = (written: string) => {
  const source = written.replace(COMMENTS, "");
  return (
    FIXED.test(source) ||
    (source.match(TEXT) ?? []).some(
      (text) =>
        COVERS_SCREEN.test(text) ||
        text.split(BETWEEN_CLASSES).some((name) => fixedClasses.has(name))
    )
  );
};

function drawsAWindow(written: string) {
  const source = written.replace(COMMENTS, "");
  return (
    importsAFrame(source) || BY_HAND.some((pattern) => pattern.test(source)) || centresABox(source)
  );
}

function filesIn(folder: string) {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter(({ name }) => CODE_FILE.test(name) && !TEST_FILE.test(name))
    .filter((entry) => entry.isFile())
    .map(({ name, parentPath }) => join(parentPath, name));
}

function resolveImport(from: string, name: string) {
  const base = name.startsWith("@/") ? join(SRC, name.slice(2)) : join(dirname(from), name);
  if (!(name.startsWith("@/") || name.startsWith("."))) {
    return;
  }
  return ["", ".tsx", ".ts", ".jsx", ".js", "/index.tsx", "/index.ts", "/index.js"]
    .map((end) => `${base}${end}`)
    .find((file) => existsSync(file) && statSync(file).isFile());
}

/** The CRM's own files, and every component they use from elsewhere. */
function crmFiles() {
  const seen = new Set(ROOTS.flatMap(filesIn));
  for (const file of seen) {
    if (CODE_FILE.test(file)) {
      for (const [, name] of readFileSync(file, "utf8").matchAll(LOADS)) {
        const used = resolveImport(file, name);
        if (used && CODE_FILE.test(used) && !TEST_FILE.test(used)) {
          seen.add(used);
        }
      }
    }
  }
  return [...seen];
}

const nameIn = (file: string) => relative(SRC, file);

/** Whether a popover of this file holds something to fill in, also in a part from another file. */
function fillsInBeside(file: string) {
  const seen = new Set([file]);
  for (const part of seen) {
    const source = readFileSync(part, "utf8").replace(COMMENTS, "");
    // What opens the side panel from there is where it belongs.
    if (IN_A_PANEL.test(source)) {
      continue;
    }
    if (FILLED_IN.test(source)) {
      return true;
    }
    for (const [, names, from] of source.matchAll(IMPORTS)) {
      const isDrawn = (names.match(WORD) ?? []).some((name) => source.includes(`<${name}`));
      const used = isDrawn ? resolveImport(part, from) : undefined;
      if (used && nameIn(used).startsWith("components/") && !UI_KIT.test(nameIn(used))) {
        seen.add(used);
      }
    }
  }
  return false;
}

describe("One side panel", () => {
  test("Nothing the CRM shows opens in a window of its own", () => {
    const found = crmFiles()
      .filter((file) => drawsAWindow(readFileSync(file, "utf8")))
      .map((file) => relative(SRC, file))
      .filter((file) => file !== PACKAGE_DOOR);
    // A new name here is a new centred window. Put its contents in PortalPanel instead.
    expect(new Set(found)).toEqual(new Set(Object.keys(WINDOWS)));
  });

  test("Nothing else lies over the page", () => {
    const found = crmFiles()
      .filter((file) => laysOverThePage(readFileSync(file, "utf8")))
      .map(nameIn)
      .filter((file) => !(file in WINDOWS));
    // A new name here may be a box made by hand. Put a form in PortalPanel, and say what else it is.
    expect(new Set(found)).toEqual(new Set(Object.keys(OVER_THE_PAGE)));
  });

  test("Nobody fills in a record in a small box beside its button", () => {
    const found = crmFiles()
      .filter((file) => POPOVER.test(readFileSync(file, "utf8")) && fillsInBeside(file))
      .map(nameIn);
    expect(new Set(found)).toEqual(new Set(Object.keys(FILLED_IN_BESIDE)));
  });

  test("Only a record opens in the record's own drawer; a form goes in PortalPanel", () => {
    const users = crmFiles()
      .filter((file) => RECORD_DRAWER.test(readFileSync(file, "utf8")))
      .map((file) => relative(SRC, file));
    // What opens beside a trip in Operations is a record too: a person, a room list, a tour manager.
    expect(new Set(users)).toEqual(
      new Set([
        "components/portal/operations/ThingPanel.tsx",
        "components/portal/record/RecordDrawerFrame.tsx",
      ])
    );
  });

  test("Every side panel ends above a phone's keyboard", () => {
    // Without this, Save lies under the keyboard while somebody types.
    const panels = Object.keys(WINDOWS).filter((file) =>
      readFileSync(join(SRC, file), "utf8").includes("portal-record-drawer ")
    );
    expect(panels).toContain("components/portal/PortalPanel.tsx");
    expect(panels).toContain("components/portal/record/RecordDrawer.tsx");
    const without = panels.filter(
      (file) => !readFileSync(join(SRC, file), "utf8").includes("keepAboveKeyboard()")
    );
    expect(without).toEqual([]);
    expect(readFileSync(join(SRC, "app/globals.css"), "utf8")).toMatch(KEYBOARD_RULE);
  });

  test("Components from outside the portal folder are looked at too", () => {
    const files = crmFiles().map((file) => relative(SRC, file));
    expect(files).toContain("components/ui/application-dialog.tsx");
    expect(files.some((file) => file.startsWith("components/motion-ui/"))).toBe(true);
  });

  test.each([
    'import { ControlledDialog } from "@/components/ui/application-dialog";',
    'import { ControlledDialog as Sheet } from "@/components/ui/application-dialog";',
    'import {\n  ControlledDialogTitle,\n  ControlledAlertDialog as Box,\n} from "../ui/application-dialog";',
    'import { Dialog } from "@/components/ui/foundation/base";',
    'import { Dialog as Pane } from "@/components/ui/foundation/base";',
    'import * as Base from "@base-ui/react";',
    'import { Dialog } from "@base-ui/react/dialog";',
    'export { ControlledDialog as Box } from "./application-dialog";',
    'const Box = lazy(() => import("@/components/ui/application-dialog"));',
    'import { Drawer } from "vaul";',
    "<div aria-modal>",
    '<div popover="auto">',
    "<dialog open>",
    '<div role="dialog">',
    'const props = { role: "dialog" };',
    "ref.current.showModal()",
    '<div className="fixed inset-0 z-50 grid place-items-center">',
    '<div className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">',
    "<div className={`fixed inset-0 flex items-center justify-center`}>",
  ])("The check sees a window drawn with %s", (source) => {
    expect(drawsAWindow(source)).toBe(true);
  });

  test.each([
    'import { ControlledDialogClose, ControlledDialogTitle } from "@/components/ui/application-dialog";',
    'import type { ControlledDialogProps } from "@/components/ui/application-dialog";',
    'import { Popover } from "@/components/ui/foundation/base";',
    "document.querySelector('[role=\"dialog\"]')",
    '// a role="dialog" in words',
    '<div className="flex items-center">',
  ])("The check lets %s pass", (source) => {
    expect(drawsAWindow(source)).toBe(false);
  });

  test.each([
    '<div className={cn("fixed inset-0", "grid", "place-items-center")}>',
    '<div className={cn("fixed inset-x-0 top-20", "mx-auto max-w-md")}>',
    '<div style={{ inset: 0, margin: "auto", position: "fixed" }}>',
    '<div className="portal-menu-sheet">',
  ])("The check sees what lies over the page in %s", (source) => {
    expect(laysOverThePage(source)).toBe(true);
  });

  test.each([
    'document.querySelector(".portal-menu-sheet")',
    '<table className="w-full table-fixed">',
    '<div className="absolute inset-0">',
  ])("The check finds nothing over the page in %s", (source) => {
    expect(laysOverThePage(source)).toBe(false);
  });

  test("Only a real test file is left out, whatever its name says", () => {
    expect(TEST_FILE.test("LatestDialog.tsx")).toBe(false);
    expect(TEST_FILE.test("SaveViewDialog.mounted.test.jsx")).toBe(true);
  });
});
