import { afterEach, expect, spyOn, test } from "bun:test";
import { JSDOM } from "jsdom";
import { openLayer } from "@/lib/portal/pageLeave";
import { commandPaletteResults } from "./commandPaletteResults";

const dom = new JSDOM("", { url: "https://citius.test/portal/travellers" });
globalThis.window = dom.window;
const { runCommand } = commandPaletteResults;
const navigated = [];
const navigate = (href) => navigated.push(href);
const wait = () => new Promise((resolve) => setTimeout(resolve, 10));

afterEach(() => navigated.splice(0));

test.each([
  ["a new form", undefined],
  ["a saved view of this page", "/portal/travellers?status=open"],
])("%s waits until the open panel has closed, which may ask first", async (_name, href) => {
  let asked = 0;
  let ran = 0;
  const panel = openLayer({
    back: () => undefined,
    leave: () => {
      asked += 1;
    },
  });
  runCommand(
    {
      href,
      run: () => {
        ran += 1;
      },
    },
    { navigate }
  );
  await wait();
  expect([asked, ran]).toEqual([1, 0]);
  panel.remove();
  await wait();
  expect([asked, ran]).toEqual([1, 1]);
  expect(navigated).toEqual([]);
});

test("With no panel open a command runs at once", () => {
  let ran = 0;
  runCommand(
    {
      run: () => {
        ran += 1;
      },
    },
    { navigate }
  );
  expect(ran).toBe(1);
});

test("Another page opens in the app, or in a new tab when asked", () => {
  const opened = spyOn(window, "open").mockImplementation(() => null);
  runCommand({ href: "/portal/visa" }, { navigate });
  expect(navigated).toEqual(["/portal/visa"]);
  runCommand({ href: "/portal/visa" }, { navigate, newTab: true });
  expect(opened).toHaveBeenCalledTimes(1);
  expect(navigated).toEqual(["/portal/visa"]);
});
