import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { JSDOM } from "jsdom";
import {
  PathnameContext,
  SearchParamsContext,
} from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { act } from "react";

/** Every page that says something went wrong, read from the folders, so a new one is pressed too. */
const ERROR_PAGE = /(?:^|\/)(?:global-)?error\.(?:js|tsx)$/;
const files = readdirSync(import.meta.dir, { recursive: true })
  .map(String)
  .filter((file) => ERROR_PAGE.test(file))
  .sort();
const AGAIN = /try again|reload|retry/i;
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citius.test/portal",
});

let createRoot;
beforeAll(async () => {
  Object.assign(globalThis, {
    document: dom.window.document,
    Element: dom.window.Element,
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    Node: dom.window.Node,
    window: dom.window,
  });
  mock.module("next/image", () => ({ default: ({ alt }) => <span>{alt}</span> }));
  // The fonts are made by the build.
  const font = () => ({ className: "", variable: "" });
  mock.module("next/font/google", () => ({ Inter: font, Poppins: font }));
  ({ createRoot } = await import("react-dom/client"));
});
afterAll(() => {
  mock.restore();
  dom.window.close();
});

describe("every error page", () => {
  test("is found", () => {
    expect(files.length).toBeGreaterThan(5);
  });

  test.each(files)(
    "%s tries again when it is asked to, and every other button does something",
    async (file) => {
      const { default: ErrorPage } = await import(join(import.meta.dir, file));
      const again = mock(() => undefined);
      const place = document.body.appendChild(document.createElement("div"));
      const root = createRoot(place);
      await act(async () =>
        root.render(
          <PathnameContext.Provider value="/portal">
            <SearchParamsContext.Provider value={new URLSearchParams()}>
              <ErrorPage error={new Error("network")} reset={again} retry={again} />
            </SearchParamsContext.Provider>
          </PathnameContext.Provider>
        )
      );
      const button = [...document.querySelectorAll("button")].find((each) =>
        AGAIN.test(each.textContent)
      );
      await act(async () => button.click());
      expect(again).toHaveBeenCalledTimes(1);
      for (const other of [...place.querySelectorAll("button")].filter((each) => each !== button)) {
        const before = place.innerHTML;
        // biome-ignore lint/performance/noAwaitInLoops: one press after another
        await act(async () => other.click());
        expect(place.innerHTML, other.textContent).not.toBe(before);
      }
      await act(async () => root.unmount());
      place.remove();
    }
  );
});
