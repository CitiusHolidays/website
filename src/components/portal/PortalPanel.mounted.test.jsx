// biome-ignore-all lint/performance/noJsxPropsBind: mounted test callbacks stay close to their harness.
// biome-ignore-all lint/suspicious/useAwait: React act callbacks intentionally flush synchronously.

import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { act, useState } from "react";
import { leavePanelFor, openLayer } from "@/lib/portal/pageLeave";
import { keyboardInset } from "@/lib/portal/panelKeyboard";
import { showRecordInPanel } from "@/lib/portal/panelLayers";
import { dialogIsGone, dialogIsIn, questionIsIn, until } from "./portalTestWaits";
import {
  findButton,
  installPortalDom,
  typeInto,
} from "./workspace/officeCheckIn/officeCheckInTestHarness";

const LIST = "/portal/queries";
const dom = installPortalDom(`https://citius.test${LIST}`);
const parts = {};
let unmount = () => undefined;
let closes = 0;

beforeAll(async () => {
  const loaded = await Promise.all([
    import("react-dom/client"),
    import("./PortalConfirmDialog"),
    import("./PortalPanel"),
    import("./PortalUnsavedChanges"),
  ]);
  Object.assign(parts, ...loaded);
});
afterEach(() => unmount());
afterAll(() => dom.window.close());

function NameForm({ busy, onClose, open }) {
  const [name, setName] = useState("");
  const { allowClose } = parts.useUnsavedChangesGuard({
    busy: () => busy,
    close: onClose,
    open,
    unsaved: name !== "",
  });
  return (
    <parts.PortalPanel allowClose={allowClose} busy={busy} onClose={onClose} open={open}>
      <parts.PanelHead title="Add a name" />
      <label>
        Name
        <input onChange={(event) => setName(event.target.value)} value={name} />
      </label>
    </parts.PortalPanel>
  );
}

function Page({ busy }) {
  const [open, setOpen] = useState(false);
  const close = () => {
    closes += 1;
    setOpen(false);
  };
  return (
    <>
      <button id="opener" onClick={() => setOpen(true)} type="button">
        Add
      </button>
      <NameForm busy={busy} onClose={close} open={open} />
    </>
  );
}

async function openPanel({ busy = false, search = "" } = {}) {
  closes = 0;
  dom.window.history.pushState(null, "", "/portal/dashboard");
  dom.window.history.pushState(null, "", `${LIST}${search}`);
  const container = document.createElement("div");
  document.body.append(container);
  const root = parts.createRoot(container);
  unmount = async () => {
    await act(async () => root.unmount());
    container.remove();
  };
  await act(async () =>
    root.render(
      <parts.PortalConfirmProvider>
        <Page busy={busy} />
      </parts.PortalConfirmProvider>
    )
  );
  const opener = container.querySelector("#opener");
  opener.focus();
  await act(async () => opener.click());
  await until(dialogIsIn);
  return opener;
}

const panel = () => document.querySelector('[role="dialog"]');
const aMoment = () => act(async () => new Promise((resolve) => setTimeout(resolve, 60)));
const pressEscape = () =>
  document.activeElement.dispatchEvent(
    new KeyboardEvent("keydown", { bubbles: true, key: "Escape" })
  );
function pressOutside() {
  const scrim = document.querySelector(".portal-record-scrim");
  scrim.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  scrim.dispatchEvent(new MouseEvent("click", { bubbles: true }));
}

const WAYS = [
  ["Escape", pressEscape],
  ["a click outside", pressOutside],
  ["Back", () => dom.window.history.back()],
];

test.each(WAYS)(
  "%s closes a panel with nothing typed at once, on the same page",
  async (_, leave) => {
    const opener = await openPanel();
    await act(async () => leave());
    await until(() => dialogIsGone(opener));
    expect(closes).toBe(1);
    expect(dom.window.location.pathname).toBe(LIST);
    expect(document.activeElement).toBe(opener);
  }
);

test.each(WAYS)("%s asks when something was typed, and keeps it", async (_, leave) => {
  await openPanel();
  await act(async () => typeInto(dom, panel().querySelector("input"), "Asha"));
  await act(async () => leave());
  await until(questionIsIn);
  const question = document.querySelector('[role="alertdialog"]');
  await act(async () => findButton(question, "Keep editing").click());
  await until(dialogIsIn);
  expect(closes).toBe(0);
  expect(panel().querySelector("input").value).toBe("Asha");
  expect(dom.window.location.pathname).toBe(LIST);
});

test.each(WAYS)("%s does nothing while a save runs", async (_, leave) => {
  await openPanel({ busy: true });
  await act(async () => leave());
  await aMoment();
  expect(closes).toBe(0);
  expect(panel()).not.toBeNull();
  expect(findButton(panel(), "Close dialog").disabled).toBe(true);
  expect(dom.window.location.pathname).toBe(LIST);
});

test("A panel over a record shows the way back to it, and one over the list does not", async () => {
  const hideRecord = showRecordInPanel("traveller");
  const opener = await openPanel();
  await act(async () => findButton(panel(), "Back to traveller").click());
  await until(() => dialogIsGone(opener));
  expect(closes).toBe(1);
  await act(async () => hideRecord());
  await act(async () => opener.click());
  await until(dialogIsIn);
  expect(findButton(panel(), "Back to traveller")).toBeUndefined();
});

test("Back leaves the page for a form that a link opened with it", async () => {
  await openPanel({ search: "?open=jobCard&queryId=q-1" });
  await act(async () => dom.window.history.back());
  await aMoment();
  expect(dom.window.location.pathname).toBe("/portal/dashboard");
});

test("The panel is named by its title and holds the page still", async () => {
  await openPanel();
  const { id } = panel().querySelector("h2");
  expect(panel().getAttribute("aria-labelledby")).toBe(id);
  expect(panel().getAttribute("aria-modal")).toBe("true");
  await until(() => document.body.style.overflowY === "hidden");
  expect(document.body.style.overflowY).toBe("hidden");
});

test("Back goes to the panel on top, and passes once none is open", async () => {
  dom.window.history.pushState(null, "", "/portal/dashboard");
  dom.window.history.pushState(null, "", LIST);
  const closed = [];
  const lower = openLayer({ back: () => closed.push("lower") });
  const upper = openLayer({ back: () => closed.push("upper") });
  dom.window.history.back();
  await aMoment();
  expect(closed).toEqual(["upper"]);
  upper.remove();
  lower.remove();
  dom.window.history.back();
  await aMoment();
  expect(closed).toEqual(["upper"]);
  expect(dom.window.location.pathname).toBe("/portal/dashboard");
});

test("A file preview over the panel takes Back and Escape, and the panel keeps what was typed", async () => {
  await openPanel();
  await act(async () => typeInto(dom, panel().querySelector("input"), "Asha"));
  dom.window.history.pushState(null, "", `${LIST}?preview=file`);
  const preview = openLayer({ back: null });
  await act(async () => pressEscape());
  await aMoment();
  expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  await act(async () => dom.window.history.back());
  await aMoment();
  expect(dom.window.location.search).toBe("");
  expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  expect(closes).toBe(0);
  expect(panel().querySelector("input").value).toBe("Asha");
  preview.remove();
  await act(async () => pressEscape());
  await until(questionIsIn);
  expect(closes).toBe(0);
});

test("Quick search over the panel closes alone on Back", async () => {
  await openPanel();
  let searchCloses = 0;
  const search = openLayer({
    back: () => {
      searchCloses += 1;
    },
  });
  await act(async () => dom.window.history.back());
  await aMoment();
  expect([searchCloses, closes]).toEqual([1, 0]);
  search.remove();
});

test("A command for another form closes a panel with nothing typed, then runs", async () => {
  const opener = await openPanel();
  const ran = [];
  await act(async () => leavePanelFor(() => ran.push(panel() ? "over the panel" : "alone")));
  await until(() => dialogIsGone(opener));
  await until(() => ran.length > 0);
  expect(closes).toBe(1);
  expect(ran).toHaveLength(1);
  leavePanelFor(() => ran.push("no panel"));
  expect(ran).toHaveLength(2);
});

test("A command for another form is dropped while a save runs", async () => {
  await openPanel({ busy: true });
  const ran = [];
  await act(async () => leavePanelFor(() => ran.push("ran")));
  await aMoment();
  expect(closes).toBe(0);
  await unmount();
  unmount = () => undefined;
  await aMoment();
  expect(ran).toEqual([]);
});

test("The panel ends where a phone's keyboard starts", () => {
  expect(keyboardInset({ height: 844, offsetTop: 0, scale: 1 }, 844)).toBe(0);
  expect(keyboardInset({ height: 508, offsetTop: 0, scale: 1 }, 844)).toBe(336);
  expect(keyboardInset({ height: 508, offsetTop: 200, scale: 1 }, 844)).toBe(136);
  expect(keyboardInset({ height: 790, offsetTop: 0, scale: 1 }, 844)).toBe(0);
  expect(keyboardInset({ height: 422, offsetTop: 0, scale: 2 }, 844)).toBe(0);
});
