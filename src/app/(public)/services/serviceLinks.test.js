import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Glob } from "bun";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";
import ServiceList from "./ServiceList";

const root = resolve(import.meta.dir, "../../../..");
// "/services#services-group-trips", also when the path before the # comes from the service data.
const LINK = /#(services-[a-z-]+)/g;
const STICKY = /(?:^|[\s:])(?:sticky|fixed)(?:\s|$)/;

// Home linked to the trips until it opened the enquiry with the place instead. Saved links stay good.
const targets = new Set([
  "services-group-trips",
  ...[...new Glob("src/**/*.{js,jsx,ts,tsx}").scanSync(root)]
    .filter((file) => !(file.includes(".test.") || file.includes("/portal/")))
    .flatMap((file) =>
      [...readFileSync(resolve(root, file), "utf8").matchAll(LINK)].map(([, id]) => id)
    ),
]);

describe("Links into the Services list", () => {
  const { document } = new JSDOM(renderToStaticMarkup(<ServiceList />)).window;

  // A sticky target is already in view further down its group, so the browser stops too late.
  test.each([...targets])("#%s lands on the start of something that stays put", (id) => {
    const target = document.getElementById(id);
    expect(target).not.toBeNull();
    for (let box = target; box; box = box.parentElement) {
      expect(box.className).not.toMatch(STICKY);
    }
  });
});
