import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { until } from "@/components/portal/portalTestWaits";

const dom = new JSDOM("<!doctype html><main></main>", { url: "https://citiusholidays.com/" });
const given = {};
let root;

mock.module("next/navigation", () => ({ usePathname: () => "/auth/guest" }));
mock.module("@vercel/analytics/next", () => ({
  Analytics: ({ beforeSend }) => {
    given.analytics = beforeSend;
    return null;
  },
}));
mock.module("@vercel/speed-insights/next", () => ({
  SpeedInsights: ({ beforeSend }) => {
    given.speed = beforeSend;
    return null;
  },
}));

beforeAll(async () => {
  Object.assign(globalThis, {
    document: dom.window.document,
    IS_REACT_ACT_ENVIRONMENT: true,
    window: dom.window,
  });
  const { createRoot } = await import("react-dom/client");
  const { default: RuntimeInsights } = await import("./RuntimeInsights");
  root = createRoot(document.querySelector("main"));
  await act(() => root.render(<RuntimeInsights />));
  await until(() => given.analytics && given.speed);
});
afterAll(async () => {
  await act(() => root.unmount());
  mock.restore();
  dom.window.close();
});

test.each(["analytics", "speed"])("The %s counter never gets what a person typed", (counter) => {
  const event = {
    type: "pageview",
    url: "https://citiusholidays.com/auth/guest?email=asha%40example.test&password=secret",
  };
  expect(given[counter](event)).toEqual({
    type: "pageview",
    url: "https://citiusholidays.com/auth/guest",
  });
});
