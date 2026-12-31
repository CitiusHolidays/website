import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import TurnstileWidget from "./TurnstileWidget";
import { useSecurityTokens } from "./useSecurityTokens";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com",
});
const noop = () => undefined;

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Node = dom.window.Node;
});

afterAll(() => dom.window.close());

describe("TurnstileWidget", () => {
  test("keeps bot protection out of the layout until Cloudflare requires interaction", async () => {
    let renderOptions;
    window.turnstile = {
      remove: () => undefined,
      render: (_container, options) => {
        renderOptions = options;
        return "widget-id";
      },
    };
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    await act(async () =>
      root.render(
        <TurnstileWidget appearance="interaction-only" onVerify={noop} siteKey="test-site-key" />
      )
    );

    expect(renderOptions).toMatchObject({
      appearance: "interaction-only",
      sitekey: "test-site-key",
      theme: "auto",
    });
    expect(container.querySelector("fieldset")?.className).not.toContain("min-h-[65px]");

    await act(async () => root.unmount());
    container.remove();
  });

  test("opened without a connection, the check runs once it is back, and a question gets its token", async () => {
    window.turnstile = undefined;
    const widgets = [];
    const script = () => document.getElementById("cf-turnstile-script");
    let isBoxShown;
    let takeToken;
    function Feature() {
      const { checkKey, checkProps, takeSecurityToken, ...tokens } = useSecurityTokens();
      useEffect(() => {
        ({ isBoxShown } = tokens);
        takeToken = () => takeSecurityToken(new AbortController().signal);
      });
      return <TurnstileWidget key={checkKey} siteKey="test-site-key" {...checkProps} />;
    }
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => root.render(<Feature />));
    const lost = script();
    await act(async () => lost.dispatchEvent(new window.Event("error")));
    expect(script()).toBeNull();

    await act(async () => window.dispatchEvent(new window.Event("online")));
    expect(script()).not.toBe(lost);
    window.turnstile = {
      remove: noop,
      render: (_container, options) => {
        widgets.push(options);
        return `widget-${widgets.length}`;
      },
    };
    await act(async () => script().dispatchEvent(new window.Event("load")));
    expect(widgets).toHaveLength(1);

    // Once a box is there to tick, neither the connection nor a question takes it away.
    widgets[0]["before-interactive-callback"]();
    await act(async () => window.dispatchEvent(new window.Event("online")));
    const waiting = takeToken();
    expect(widgets).toHaveLength(1);
    await act(async () => widgets[0].callback("token-1"));
    expect(await waiting).toBe("token-1");
    // Spent, so the next one is already on its way.
    expect(widgets).toHaveLength(2);
    widgets[1]["before-interactive-callback"]();
    expect(isBoxShown()).toBe(true);

    await act(async () => root.unmount());
    expect(isBoxShown()).toBe(false);
    window.dispatchEvent(new window.Event("online"));
    expect(widgets).toHaveLength(2);
    container.remove();
  });
});
