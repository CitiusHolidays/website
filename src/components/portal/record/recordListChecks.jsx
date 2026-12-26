import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { act } from "react";
import { PORTAL_PERMISSIONS as P, PORTAL_ROLES } from "@/lib/portal/constants";
import { LISTS, SHARES } from "./recordListCases";
import {
  click,
  closePage,
  closeTestBrowser,
  drawerActions,
  drawerFacts,
  drawerText,
  endPage,
  inOrder,
  inTurn,
  openedDialog,
  openListPage,
  openTestBrowser,
  press,
  requested,
  rowActions,
  rowFacts,
  runDrawerAction,
  runRowAction,
  server,
  settle,
  showEveryColumn,
  until,
} from "./recordListTestPage";
import { isSharedRecordKind } from "./recordNames";

/** What every list whose row opens its record must do. Each recordLists test file checks its share. */

function serve(
  { answers, pages, read, readsFor, rowFor, rows, source },
  listed = rows,
  role = "Admin"
) {
  const cut = (row) => rowFor?.(row, role) ?? row;
  const one = (args) => {
    const asked = new Set(Object.values(args));
    return rows.find((row) => asked.has(row.id));
  };
  if (answers) {
    server.onCall = (name) => answers[name];
  }
  server.pages = { ...pages, [source]: listed.map(cut) };
  server.reads = readsFor?.(role) ?? {};
  if (read) {
    server.reads[read] = (args) => {
      const row = one(args);
      return row ? cut(row) : null;
    };
  }
}

const linkTo = ({ kind, search }, id) =>
  `?${[search, `open=${kind}`, `id=${id}`].filter(Boolean).join("&")}`;

const openPage = (list, { link, ...options } = {}) =>
  openListPage({
    ownPage: list.ownPage,
    path: list.path,
    roles: ["Admin"],
    search: link ? linkTo(list, link) : `?${list.search ?? ""}`,
    view: list.view,
    ...options,
  });

const plain = (name, end) => (name.endsWith(` ${end}`) ? name.slice(0, -end.length - 1) : name);
const without = (names, end) => names.map((name) => plain(name, end)).sort();

function expectSameFacts(page, list, row) {
  const facts = drawerFacts(page);
  const columns = rowFacts(page, row.id);
  const { extra, places = {} } = list;
  for (const { label, pieces } of columns) {
    const name = label in places ? places[label] : label;
    const said = name === null ? drawerText(page) : facts[name];
    for (const piece of pieces) {
      expect({ label, piece, said }).toMatchObject({ said: expect.stringContaining(piece) });
    }
  }
  const known = new Set([...columns.map(({ label }) => places[label] ?? label), ...extra]);
  expect(Object.keys(facts).filter((name) => !known.has(name))).toEqual([]);
  if (facts["Job Card"] && row.jobCardId) {
    const mayOpen = page.workspace.has(P.VIEW_JOB_CARDS);
    const address = `/portal/job-cards/${row.jobCardId}`;
    expect(page.drawer().querySelector(`dd a[href="${address}"]`) !== null).toBe(mayOpen);
  }
}

/** What the drawer shows while a record loads is what it shows afterwards: nothing jumps in between. */
async function expectSamePreview(page, { kind }, row) {
  const { recordPreview } = await inTurn(() => import("./recordPreviews"));
  if (!isSharedRecordKind(kind)) {
    return;
  }
  const { code, hasState, reserved, title } = recordPreview({ id: row.id, kind }, page.workspace);
  const header = page.drawer().querySelector("header");
  const has = (selector) => header.querySelector(selector) !== null;
  const main = has('[data-testid="portal-record-main-action"]');
  const menu = has('[aria-label^="More actions"]');
  // A main button takes a line of its own on a phone, with a menu beside it or not.
  expect({ code, reserved: reserved ?? "none", title }).toEqual({
    code: header.querySelector('[aria-current="page"]').textContent,
    reserved: (main && "menu and main") || (menu && "menu") || "none",
    title: page.heading(),
  });
  expect(Boolean(hasState)).toBe(has('[data-surface="staff"]'));
}

const namesInRow = async (page, { actionName = (name) => name }, row) =>
  (await rowActions(page, row.id)).map(actionName);

/** Opens every row in turn, as one person, and compares the drawer with the row beside it. */
async function compareEveryRow(list, role) {
  serve(list, list.rows, role);
  const page = await openPage(list, { roles: [role] });
  if (!page.workspace.allowed) {
    return false;
  }
  await until(() => page.opener(list.rows[0].id));
  await showEveryColumn(page);
  await inOrder(list.rows, async (row) => {
    const allowed = await namesInRow(page, list, row);
    await click(page.opener(row.id));
    expect(page.heading()).toBe(list.title(row));
    expectSameFacts(page, list, row);
    await expectSamePreview(page, list, row);
    const inRecord = list.recordActions?.(row, role) ?? [];
    expect(without(await drawerActions(page), list.noun)).toEqual(
      [...without(allowed, list.rowName(row)), ...inRecord].sort()
    );
    await click(page.button(`Close ${list.noun}`));
    await until(() => !page.drawer());
  });
  return true;
}

/** What an action did: the question it asked, what it sent, and the form or address it opened. */
async function outcome(page, asked) {
  const { addresses } = requested;
  const opened = () => page.workspace.modal ?? openedDialog(page);
  const did = await until(() => asked ?? opened() ?? (server.calls[0] || addresses[0]));
  // Each press makes its own command id, so that a repeated send is recognised.
  const calls = server.calls.map(({ args: { commandId: _commandId, ...args }, name }) => ({
    args,
    name,
  }));
  const { form, modal } = page.workspace;
  const dialog = openedDialog(page);
  return { addresses, asked, calls, dialog, did: Boolean(did), form: modal ? form : null, modal };
}

/** Runs every action of a row from the row and from its record, each on a fresh page. */
async function compareEveryAction(list, row) {
  serve(list);
  const both = await openPage(list, { link: row.id });
  await until(() => both.opener(row.id));
  const { actionName = (name) => name } = list;
  const byPlainName = (names, end) =>
    new Map(names.map((name) => [plain(actionName(name), end), name]));
  const inRow = byPlainName(await rowActions(both, row.id), list.rowName(row));
  const inDrawer = byPlainName(await drawerActions(both), list.noun);
  await closePage();
  const done = [];
  await inOrder([...inRow.keys()], async (action) => {
    let page = await openPage(list);
    await until(() => page.opener(row.id));
    const fromRow = await outcome(page, await runRowAction(page, row.id, inRow.get(action)));
    await closePage();
    page = await openPage(list, { link: row.id });
    const fromDrawer = await outcome(page, await runDrawerAction(page, inDrawer.get(action)));
    await closePage();
    expect({ action, ...fromDrawer }).toEqual({ action, ...fromRow });
    expect({ action, did: fromRow.did }).toEqual({ action, did: true });
    done.push(action);
  });
  return done;
}

function checkList(list) {
  describe(list.kind, () => {
    const [first, second] = list.rows;

    for (const role of PORTAL_ROLES) {
      test(`The drawer holds each row's facts and actions, for ${role}`, async () => {
        const compared = await compareEveryRow(list, role);
        await closePage();
        if (role === "Admin") {
          // An Admin opens every page: a list that nobody can see is not a list that passes.
          expect(compared).toBe(true);
        }
        if (!compared) {
          // A shared link gives nothing to someone who may not open the page.
          const page = await openPage(list, { link: first.id, roles: [role] });
          expect(page.drawer()).toBeNull();
        }
      }, 60_000);
    }

    test("An action asks and sends the same from the drawer as from the row", async () => {
      const ran = [];
      await inOrder(list.rows, async (row) => ran.push(...(await compareEveryAction(list, row))));
      expect(ran.length === 0).toBe(Boolean(list.onlyOpens));
    }, 60_000);

    if (list.decided) {
      test("After a decision the record shows it and keeps the focus", async () => {
        serve(list);
        const page = await openPage(list, { link: first.id });
        const main = page.drawer().querySelector('[data-testid="portal-record-main-action"]');
        server.onCall = async () => {
          // The list has moved on before the command answers, as the live one does.
          server.pages[list.source] = list.rows.with(0, { ...first, ...list.decided });
          await act(() => page.redraw());
        };
        await click(main);
        expect(server.calls).toHaveLength(1);
        await until(() => !main.isConnected);
        expect(page.heading()).toBe(list.title(first));
        expect(page.drawer().contains(document.activeElement)).toBe(true);
      });
    }

    test("Row, card and keyboard open it; Next and Previous walk; Escape returns to the row", async () => {
      serve(list);
      const page = await openPage(list);
      await until(() => page.opener(first.id));
      await click(page.opener(first.id).closest("tr").lastElementChild);
      expect(page.heading()).toBe(list.title(first));
      expect(page.opener(first.id).getAttribute("aria-current")).toBe("true");
      const params = new URLSearchParams(window.location.search);
      expect([params.get("open"), params.get("id")]).toEqual([list.kind, first.id]);
      expect(page.button(`Previous ${list.noun}`).disabled).toBe(true);
      await click(page.button(`Next ${list.noun}`));
      expect(page.heading()).toBe(list.title(second));
      expect(drawerText(page)).toContain(`2 of ${list.rows.length}`);
      await click(page.button(`Previous ${list.noun}`));
      expect(page.heading()).toBe(list.title(first));
      await click(page.button(`Next ${list.noun}`));
      await press("Escape");
      await until(() => !page.drawer());
      expect(window.location.search).toBe(list.search ? `?${list.search}` : "");
      expect(document.activeElement).toBe(page.opener(second.id));
      await closePage();

      const phone = await openPage(list, { phone: true });
      await until(() => phone.opener(second.id));
      // The card is what holds the opener; a tap anywhere on its text opens it too.
      await click(phone.opener(second.id).parentElement.querySelector("article"));
      expect(phone.heading()).toBe(list.title(second));
    }, 30_000);

    test("A shared address opens it again, and one that is gone says so", async () => {
      serve(list);
      const page = await openPage(list, { link: second.id });
      await until(() => page.heading() === list.title(second));
      expect(page.workspace.modal).toBeNull();
      await closePage();

      const gone = await openPage(list, { link: "gone-1" });
      expect(gone.heading()).toBe(`This ${list.noun} is not available`);
      await closePage();

      if (list.read) {
        // Not among the loaded rows: the record is read by itself.
        serve(list, [first]);
        const apart = await openPage(list, { link: second.id });
        expect(apart.heading()).toBe(list.title(second));
        await settle();
      }
    }, 30_000);
  });
}

/** Checks the lists of one share, in the test file that is named after it. */
export function checkLists(share) {
  beforeAll(openTestBrowser);
  afterAll(closeTestBrowser);
  beforeEach(() => {
    server.onCall = () => undefined;
    window.localStorage.clear();
  });
  afterEach(endPage);
  const kinds = new Set(SHARES[share]);
  for (const list of LISTS.filter(({ kind }) => kinds.has(kind))) {
    checkList(list);
  }
}
