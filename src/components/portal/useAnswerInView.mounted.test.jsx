import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act, useState } from "react";

let createRoot;
let PortalForm;
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/portal/queries",
});
const shown = [];

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  for (const name of ["Element", "Event", "HTMLElement", "HTMLInputElement", "Node"]) {
    globalThis[name] = dom.window[name];
  }
  dom.window.HTMLElement.prototype.scrollIntoView = function scrollIntoView() {
    shown.push(this.textContent);
  };
  ({ createRoot } = await import("react-dom/client"));
  ({ PortalForm } = await import("./PortalForm"));
});
afterAll(() => dom.window.close());

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** Lets what was started end, and what it says be drawn. */
const settle = () => act(async () => await wait(40));
const SAVING_MS = 15;
const refuse = async (say) => {
  say("");
  await wait(SAVING_MS);
  say("Refused.");
};
/** Nothing goes on screen between two refusals, as when the browser is offline. */
const refuseAtOnce = (say) => {
  say("Refused.");
  return Promise.resolve();
};
const succeed = () => wait(SAVING_MS);

/** Two forms in one panel, and the search box of the page beside it, as Operations has them at 1440. */
function Desk({ saves }) {
  const [says, setSays] = useState({});
  return (
    <>
      <input aria-label="Search" />
      <div role="dialog">
        {Object.entries(saves).map(([name, save]) => (
          <PortalForm
            data-testid={name}
            key={name}
            onSubmit={(event) => {
              event.preventDefault();
              return save((words) => setSays((now) => ({ ...now, [name]: words })));
            }}
          >
            <input aria-label={`Note ${name}`} />
            {name === "scan" ? <p role="alert">The scan is not shown.</p> : null}
            {says[name] ? <p role="alert">{says[name]}</p> : null}
            <button type="submit">Save {name}</button>
          </PortalForm>
        ))}
      </div>
    </>
  );
}

let clean = () => undefined;
async function show(saves) {
  const box = document.body.appendChild(document.createElement("div"));
  const root = createRoot(box);
  await act(async () => root.render(<Desk saves={saves} />));
  clean = () => {
    act(() => root.unmount());
    box.remove();
  };
}
afterEach(() => {
  clean();
  shown.length = 0;
});

const part = (name) => document.querySelector(`[data-testid="${name}"]`);
const named = (name) => document.querySelector(`[aria-label="${name}"]`);
function press(name) {
  const button = part(name).querySelector("button");
  button.focus();
  act(() => button.click());
}
/** Enter in a field sends the form, and leaves the focus in the field. */
function enterIn(name) {
  named(`Note ${name}`).focus();
  act(() => part(name).requestSubmit());
}
const typeIn = (field, value) => {
  field.focus();
  field.value = value;
};
const focused = () => document.activeElement.getAttribute("aria-label") ?? focusedWords();
const focusedWords = () => document.activeElement.textContent;

test("a refusal takes the focus of whoever pressed Save and waited, each time", async () => {
  await show({ one: refuse });
  press("one");
  await settle();
  expect([focused(), shown]).toEqual(["Refused.", ["Refused."]]);
  press("one");
  await settle();
  expect([focused(), shown]).toEqual(["Refused.", ["Refused.", "Refused."]]);
});

test("a message that stands unchanged after a second refusal is shown again", async () => {
  await show({ one: refuseAtOnce });
  press("one");
  await settle();
  press("one");
  await settle();
  expect([focused(), shown]).toEqual(["Refused.", ["Refused.", "Refused."]]);
});

test("whoever types beside the panel meanwhile keeps the focus and the letters", async () => {
  await show({ one: refuse });
  press("one");
  typeIn(named("Search"), "Ash");
  await settle();
  expect([focused(), shown]).toEqual(["Search", []]);
  expect(part("one").textContent).toContain("Refused.");
});

test("Enter in a field: who waits is led to the message, who types on is not", async () => {
  await show({ one: refuse });
  enterIn("one");
  await settle();
  expect(focused()).toBe("Refused.");
  enterIn("one");
  typeIn(named("Note one"), "one letter more");
  await settle();
  expect(focused()).toBe("Note one");
});

test("a save that worked does not go to what a neighbour was refused", async () => {
  await show({ one: refuse, two: succeed });
  press("one");
  await settle();
  press("two");
  await settle();
  expect([focused(), shown]).toEqual(["Save two", ["Refused."]]);
});

test("a notice that stands there anyway is no answer", async () => {
  let isRefused = true;
  await show({ scan: (say) => (isRefused ? refuse(say) : succeed()) });
  press("scan");
  await settle();
  expect(focused()).toBe("Refused.");
  clean();
  isRefused = false;
  await show({ scan: (say) => (isRefused ? refuse(say) : succeed()) });
  press("scan");
  await settle();
  expect(focused()).toBe("Save scan");
});

test("words that come after the save is over move nothing", async () => {
  let tell;
  await show({
    one: (say) => {
      tell = say;
      return succeed();
    },
  });
  press("one");
  await settle();
  act(() => tell("A colleague saved."));
  await settle();
  expect([focused(), shown]).toEqual(["Save one", []]);
});

test("only the last of two presses is answered, and a closed panel moves nothing", async () => {
  let count = 0;
  await show({
    one: (say) => {
      count += 1;
      return refuse(say);
    },
  });
  press("one");
  press("one");
  await settle();
  expect([count, shown]).toEqual([2, ["Refused."]]);
  press("one");
  clean();
  const other = document.body.appendChild(document.createElement("input"));
  other.focus();
  await wait(SAVING_MS * 2);
  expect(document.activeElement).toBe(other);
  other.remove();
  clean = () => undefined;
});
