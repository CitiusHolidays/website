import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { FAULTS, SOUND } from "../../../e2e/helpers/layoutRuleCases";
import known from "../../../e2e/layout/known-crm-faults.json";
import { startLayoutCheck } from "./layoutCheck";
import type { KeptScreen } from "./screens";

const ROOT = resolve(import.meta.dir, "../../..");
const SKIP_LINK = /<a href="#main".*?<\/a>/s;
const OWN_RULE = /^(?:covered|too wide): /;
const CSS =
  "body{margin:0}.bar{position:fixed;inset:auto 0 0 0;height:60px;background:#fff}.end{margin-bottom:80px}.hidden{display:none}.slides{transition:left 1s,top 1s,transform 1s}";

const screen = (name: string, body: string): KeptScreen => ({
  height: 844,
  html: `<body>${body}</body>`,
  name,
  parts: [name],
  phone: true,
  width: 390,
});

describe("Layout check", () => {
  test("Finds what covers a button and what is too wide, and nothing on a sound page", async () => {
    const check = startLayoutCheck({ css: CSS, root: ROOT });
    const rows = '<p style="height:900px">Rows</p>';
    check.take(screen("sound", `${rows}<button class="end">Save</button><div class="bar"></div>`));
    check.take(screen("covered", `${rows}<button>Save</button><div class="bar"></div>`));
    check.take(screen("wide", '<div style="width:500px">Too wide</div>'));
    const form = (overflow: string) =>
      `<form style="height:300px;overflow:${overflow}"><p style="height:500px">Fields</p><button>Keep</button></form>`;
    check.take(screen("out of reach", form("hidden")));
    check.take(screen("within reach", form("auto")));
    check.take(screen("not shown", '<button class="hidden">Save</button><p>Words</p>'));
    const shell = (inner: string) =>
      `<div class="portal-shell" style="overflow-x:clip">${inner}</div>`;
    const long = '<p style="width:600px">Too long</p>';
    check.take(screen("cut off", shell(long)));
    check.take(screen("scrolls", shell(`<div style="overflow-x:auto">${long}</div>`)));
    const popup = (width: number) =>
      `<div role="presentation" class="slides" style="position:fixed;top:0;left:0;transform:translate(120px,48px);--anchor-width:120px"><p style="width:${width}px">Pop-up</p></div>`;
    check.take(screen("pop-up", shell(popup(300))));
    check.take(screen("wide pop-up", shell(popup(400))));
    const { faults, screens } = await check.finish();
    expect(screens).toBe(10);
    const byScreen = Object.fromEntries(faults.map((fault) => [fault.screen, fault.faults]));
    expect(Object.keys(byScreen).sort()).toEqual([
      "covered",
      "cut off",
      "out of reach",
      "wide",
      "wide pop-up",
    ]);
    expect(byScreen.covered).toEqual([
      expect.stringContaining('"Save" lies under div'),
      expect.stringContaining('unseen: button "Save"'),
    ]);
    expect(byScreen["cut off"]).toEqual([expect.stringContaining('"Too long"')]);
    expect(byScreen.wide?.[0]).toBe("The page is 110 pixels wider than its window");
  }, 30_000);

  test("Draws with the same rules as the public pages, and each of them finds its fault", async () => {
    const check = startLayoutCheck({ css: CSS, root: ROOT });
    // Shown only while the keyboard is on it, and the flows' own look at buttons does not know that.
    check.take(screen("sound", SOUND.replace(SKIP_LINK, "")));
    for (const [name, [body]] of Object.entries(FAULTS)) {
      check.take(screen(name, body));
    }
    const { faults } = await check.finish();
    const byScreen = new Map(faults.map((fault) => [fault.screen, fault.faults]));
    expect(byScreen.get("sound")).toBeUndefined();
    // What is covered or scrolls sideways has the words of the flows' own look.
    const OWN = [" lies under ", " pixels wider than its window"];
    const isSaid = (found: string, fault: string) =>
      found.startsWith(fault) ||
      (OWN_RULE.test(fault) && OWN.some((words) => found.includes(words)));
    const missed = Object.entries(FAULTS)
      .filter(([name, [, fault]]) => !byScreen.get(name)?.some((each) => isSaid(each, fault)))
      .map(([name]) => name);
    expect(missed).toEqual([]);
  }, 30_000);

  /** Only ever lower this. */
  const KNOWN_TODAY = 4;
  test("Has a list of known faults that only gets shorter, each with its reason", () => {
    expect(known.length).toBeLessThanOrEqual(KNOWN_TODAY);
    expect(known.filter(({ why }) => why.length < 20)).toEqual([]);
  });
});
