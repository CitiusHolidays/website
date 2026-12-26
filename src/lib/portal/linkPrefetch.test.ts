import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { JSDOM } from "jsdom";
import { pageAbout, pagesOnScreen, whenPageChanges } from "./linkPrefetch";

const originals = {
  document: globalThis.document,
  Element: globalThis.Element,
  window: globalThis.window,
};
const COMPONENT_FILE = /\.(js|tsx)$/;
const LINKS = /<Link\b/g;
/** Held back, or one of the two kinds of link that fetch a page without code of its own. */
const HELD_BACK = /\bprefetch=\{(false|isCheapToFetch|browserSavesData)|\bprefetch: false/g;
const PAGE = `
  <a id="list" href="/portal/queries">Queries</a>
  <a href="/portal/approvals" data-waits-for-intent="true">An area of the rail</a>
  <a id="here" href="/portal/job-cards">Job Cards</a>
  <a id="filter" href="/portal/job-cards?stage=confirmed">Confirmed</a>
  <a id="file" href="/api/portal/files/query/1">File</a>
  <a id="tab" href="/portal/finance" target="_blank">Finance</a>
  <a id="site" href="https://example.com/portal">Elsewhere</a>
  <table><tbody>
    <tr><td id="cell">Trip one</td><td><a data-slot="record-opener" href="/portal/job-cards/one">Open</a></td></tr>
    <tr><td><a data-slot="record-opener" href="/portal/job-cards/two">Open</a></td></tr>
    <tr><td id="drawer">Drawer</td><td><button data-slot="record-opener">Open</button></td></tr>
  </tbody></table>
  <a data-below href="/portal/tickets">Tickets</a>`;

beforeEach(() => {
  const { window } = new JSDOM(PAGE, { url: "https://citius.test/portal/job-cards" });
  for (const link of window.document.querySelectorAll("a")) {
    const top = link.hasAttribute("data-below") ? 5000 : 10;
    link.getBoundingClientRect = () => new window.DOMRect(0, top, 100, 20);
  }
  Object.assign(globalThis, {
    document: window.document,
    Element: window.Element,
    window,
  });
});
afterEach(() => {
  Object.assign(globalThis, originals);
});

const about = (id: string) => pageAbout(document.getElementById(id));

describe("The pages a person may open next", () => {
  test("Pointing at a link, or at a row that follows one, names its page", () => {
    expect(about("list")).toBe("/portal/queries");
    expect(about("filter")).toBe("/portal/job-cards?stage=confirmed");
    expect(about("cell")).toBe("/portal/job-cards/one");
  });

  test("Files, new tabs, other sites, this page and drawer rows name none", () => {
    for (const id of ["file", "tab", "site", "here", "drawer"]) {
      expect(about(id)).toBeNull();
    }
    expect(pageAbout(null)).toBeNull();
  });

  test("Every other page on screen is named once, without links that wait for intent or stand further down", () => {
    expect(pagesOnScreen()).toEqual([
      "/portal/queries",
      "/portal/job-cards?stage=confirmed",
      "/portal/job-cards/one",
      "/portal/job-cards/two",
    ]);
  });

  test("New content and a scroll each ask for one more look, until it is stopped", async () => {
    const look = mock(() => undefined);
    const stop = whenPageChanges(look);
    document.body.append(document.createElement("a"), document.createElement("a"));
    await sleep(400);
    expect(look).toHaveBeenCalledTimes(1);
    document.dispatchEvent(new window.Event("scrollend"));
    await sleep(400);
    expect(look).toHaveBeenCalledTimes(2);
    document.body.append(document.createElement("a"));
    stop();
    await sleep(400);
    expect(look).toHaveBeenCalledTimes(2);
  });
});

test("No portal link downloads another page's code while a page is opening", () => {
  const root = join(import.meta.dir, "../../components/portal");
  const missing = readdirSync(root, { encoding: "utf8", recursive: true })
    .filter((file) => COMPONENT_FILE.test(file) && !file.includes(".test."))
    .filter((file) => {
      const source = readFileSync(join(root, file), "utf8");
      const links = source.match(LINKS)?.length ?? 0;
      return source.includes('from "next/link"') && links > (source.match(HELD_BACK)?.length ?? 0);
    });
  expect(missing).toEqual([]);
});
