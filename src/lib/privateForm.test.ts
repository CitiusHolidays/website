import { afterEach, beforeEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { JSDOM } from "jsdom";
import { EARLY_FORM_PATH, HOLD_UNANSWERED_FORMS, PRIVATE_FORM } from "./privateForm";

const PAGE = "https://citiusholidays.com/auth/guest";
let dom: JSDOM;
/** Every sending that the browser would go on with by itself. */
let gone: Event[];

beforeEach(() => {
  gone = [];
  dom = new JSDOM(
    `<!doctype html><script>${HOLD_UNANSWERED_FORMS}</script>
     <form action="${PRIVATE_FORM.action}" method="${PRIVATE_FORM.method}">
       <input name="email"><input name="password" type="password"><button>Sign in</button>
     </form>`,
    { runScripts: "dangerously", url: PAGE }
  );
  dom.window.addEventListener("submit", (event) => {
    if (!event.defaultPrevented) {
      gone.push(event);
    }
  });
});
afterEach(() => dom.window.close());

test.each([
  ["its button", () => dom.window.document.querySelector("button")?.click()],
  ["requestSubmit", () => dom.window.document.querySelector("form")?.requestSubmit()],
])("A form that no script has answered is not sent by %s, and keeps its words", (_way, send) => {
  const password = dom.window.document.querySelector<HTMLInputElement>('[name="password"]');
  if (!password) {
    throw new Error("The fixture is incomplete");
  }
  password.value = "a made-up secret";
  send();
  expect(gone).toEqual([]);
  expect(password.value).toBe("a made-up secret");
  expect(dom.window.location.href).toBe(PAGE);
});

test("A form whose script answers is left to it", () => {
  const answered: boolean[] = [];
  dom.window.document.addEventListener("submit", (event) => {
    answered.push(event.defaultPrevented);
    event.preventDefault();
  });
  dom.window.document.querySelector("button")?.click();
  expect(answered).toEqual([false]);
});

test("Sent without asking the page, the fields go in the body and not in the address", () => {
  const form = dom.window.document.querySelector("form");
  expect(form?.method).toBe("post");
  expect(form?.action).toBe(new URL(EARLY_FORM_PATH, PAGE).href);
});

test("Every page has the script before its first form", () => {
  const layout = readFileSync(join(import.meta.dir, "../app/layout.js"), "utf8");
  const script = layout.indexOf("__html: HOLD_UNANSWERED_FORMS");
  expect(script).toBeGreaterThan(layout.indexOf("<body"));
  expect(script).toBeLessThan(layout.indexOf("{children}", layout.indexOf("<body")));
});
