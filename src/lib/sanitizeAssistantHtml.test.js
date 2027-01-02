import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { sanitizeAssistantHtml } from "./sanitizeAssistantHtml.js";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com",
});

beforeAll(() => {
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
});

afterAll(() => {
  dom.window.close();
  globalThis.window = undefined;
  globalThis.document = undefined;
});

describe("SanitizeAssistantHtml", () => {
  test("Strips script tags and event handlers", () => {
    const dirty = '<p>Hello</p><script>alert(1)</script><img src=x onerror="alert(1)">';
    const clean = sanitizeAssistantHtml(dirty);
    expect(clean).toContain("<p>Hello</p>");
    expect(clean.toLowerCase()).not.toContain("script");
    expect(clean.toLowerCase()).not.toContain("onerror");
    expect(clean.toLowerCase()).not.toContain("img");
  });

  test.each([
    [
      "Keep luggage <ten kg per person. Day 2: Leh",
      "Keep luggage &lt;ten kg per person. Day 2: Leh",
    ],
    ["Keep luggage <ten", "Keep luggage &lt;ten"],
    ["For <ten people", "For &lt;ten people"],
    ["Under <a hundred kg. Day 2: Leh", "Under &lt;a hundred kg. Day 2: Leh"],
    ["Up to <b 500", "Up to &lt;b 500"],
    ["Below 1 <s 2", "Below 1 &lt;s 2"],
    ["Keep a<b and c>d", "Keep a&lt;b and c>d"],
    ["<ten kg\n<p>Day 2: <b>Leh</b></p>", "&lt;ten kg\n<p>Day 2: <b>Leh</b></p>"],
    // Still being written, so it is not shown for a moment.
    ["Arrive <stro", "Arrive "],
  ])("Keeps every word around a lone sign: %s", (answer, clean) => {
    expect(sanitizeAssistantHtml(answer)).toBe(clean);
  });

  test.each([
    "<ten <img src=x onerror=alert(1)>",
    "<made-up onclick=alert(1)>Leh</made-up>",
    "<ten<script>alert(1)</script>",
    "<img src=x onerror=alert(1)//",
    "<img/src=x/onerror=alert(1)>",
    "<b and <img src=x onerror=alert(1)> c>d",
    "<a title='>' onclick=alert(1)>Leh</a>",
    '<p title="5 <b" onclick=alert(1)>Leh</p>',
    "<script async>alert(1)</script>",
    "<math><style><img src=x onerror=alert(1)></style></math>",
  ])("Lets nothing run from %s", (answer) => {
    const page = dom.window.document.createElement("div");
    page.innerHTML = sanitizeAssistantHtml(answer);
    expect([...page.querySelectorAll("*")].flatMap((part) => [...part.attributes])).toEqual([]);
    expect(page.querySelector("script, img, style, made-up")).toBeNull();
  });

  test("Keeps allowlisted formatting tags", () => {
    const html = "<h3>Title</h3><ul><li><strong>One</strong></li></ul>";
    expect(sanitizeAssistantHtml(html)).toBe(html);
  });
});
