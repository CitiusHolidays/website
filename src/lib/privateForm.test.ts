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
       <input name="email"><input name="password" type="password">
       <p><button id="eye" type="button">Show password</button></p>
       <p><button type="submit">Sign in</button><span role="status"><span data-early-press hidden>Still loading</span></span></p>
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
  ["its button", () => dom.window.document.querySelector<HTMLElement>("[type=submit]")?.click()],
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
  dom.window.document.querySelector<HTMLElement>("[type=submit]")?.click();
  expect(line()?.hidden).toBe(true);
  expect(answered).toEqual([false]);
});

const line = () => dom.window.document.querySelector<HTMLElement>("[data-early-press]");

test.each(["[type=submit]", "#eye"])("A button pressed early says so once: %s", (button) => {
  const { body } = dom.window.document;
  expect(line()?.hidden).toBe(true);
  for (let press = 0; press < 3; press += 1) {
    dom.window.document.querySelector<HTMLElement>(button)?.click();
  }
  expect(line()?.hidden).toBe(false);
  expect(body.textContent?.split("Still loading")).toHaveLength(2);
  expect(gone).toEqual([]);
});

test("A button outside a form shows the line beside it, and a button without one nothing", () => {
  const { body } = dom.window.document;
  body.insertAdjacentHTML(
    "beforeend",
    `<div><button id="google" type="button">Google</button>
      <span role="status"><span data-early-press hidden id="beside">Still loading</span></span></div>
     <button id="menu" type="button">Menu</button>`
  );
  body.querySelector<HTMLElement>("#menu")?.click();
  expect(body.querySelectorAll("[data-early-press][hidden]")).toHaveLength(2);
  body.querySelector<HTMLElement>("#google")?.click();
  expect(body.querySelector<HTMLElement>("#beside")?.hidden).toBe(false);
  expect(line()?.hidden).toBe(true);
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

test("A button that its own press takes off the page is no fault", () => {
  const faults: string[] = [];
  dom.window.addEventListener("error", (event) => {
    faults.push(event.message);
  });
  const eye = dom.window.document.querySelector<HTMLElement>("#eye");
  eye?.addEventListener("click", () => eye.remove());
  eye?.click();
  expect(faults).toEqual([]);
  expect(line()?.hidden).toBe(true);
});
