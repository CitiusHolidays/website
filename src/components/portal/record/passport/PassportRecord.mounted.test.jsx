import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { act } from "react";
import {
  click,
  closeTestBrowser,
  drawerActions,
  drawerFacts,
  endPage,
  openedDialog,
  openListPage,
  openTestBrowser,
  press,
  runDrawerAction,
  server,
  until,
} from "../recordListTestPage";

const OPEN = "crm/passportCheck:openPassportCheck";
const DECIDE = "crm/passportCheckActions:decidePassportCheck";

const row = (id, fullName, more = {}) => ({
  clientName: "Utopia Tours",
  fullName,
  hasPassportScan: true,
  id,
  jobCardId: "job-1",
  jobCode: "JC-1",
  passportCheckStatus: "pending",
  passportStatus: "Received",
  ...more,
});
const ROWS = [row("t-1", "Anna Maria Eriksson"), row("t-2", "Bo Eriksson")];
/** The specimen passport of the ICAO standard. No real traveller is in these tests. */
const DETAILS = {
  canDecide: true,
  checkedAt: null,
  checkedByName: "",
  detailsUnreadable: false,
  driveFileId: null,
  duplicateTraveller: null,
  fields: {
    dateOfBirth: "1974-08-12",
    expiryDate: "2034-04-15",
    issueDate: "2024-04-16",
    nationality: "UTOPIAN",
    number: "L898902C3",
    placeOfBirth: "ZENITH",
    placeOfIssue: "NORTHPORT",
    sex: "F",
  },
  fullName: "Anna Maria Eriksson",
  givenNames: "Anna Maria",
  hasScan: false,
  reason: null,
  revision: 7,
  status: "pending",
  surname: "Eriksson",
  warnings: [],
};

beforeAll(openTestBrowser);
afterEach(endPage);
afterAll(closeTestBrowser);

const openRecord = (rows, id, roles = ["Admin"]) => {
  server.pages = { "crm/travellers:listPage": rows };
  server.reads = {
    "crm/travellers:getListRow": ({ travellerId }) =>
      server.pages["crm/travellers:listPage"].find((one) => one.id === travellerId) ?? null,
  };
  return openListPage({
    path: "/portal/passport",
    roles,
    search: `?open=passport&id=${id}`,
    view: "passport",
  });
};

test("The open record leads to the check, which goes on when the traveller leaves the list", async () => {
  const page = await openRecord(ROWS, "t-1");
  server.onCall = async (name, { travellerId }) => {
    if (name === OPEN) {
      const { fullName } = ROWS.find(({ id }) => id === travellerId);
      return { ...DETAILS, fullName, travellerId };
    }
    // The list has moved on before the decision is answered, as the live one does.
    const [first, second] = ROWS;
    server.pages["crm/travellers:listPage"] = [second];
    server.reads["crm/travellers:getListRow"] = () => ({
      ...first,
      passportCheckStatus: "verified",
    });
    await act(() => page.redraw());
    return { revision: 8, status: "verified" };
  };
  expect(drawerFacts(page)["Details Check"]).toBe("Not checked");
  await runDrawerAction(page, "Check details");
  await until(() => page.button("Mark verified"));
  await click(page.button("Mark verified"));
  await until(() => page.button("Check next traveller"));
  expect(openedDialog(page)).toContain("Anna Maria Eriksson is marked verified.");
  expect(drawerFacts(page)["Details Check"]).toBe("Verified");
  await click(page.button("Check next traveller"));
  await until(() => page.button("Mark verified"));
  expect(openedDialog(page)).toContain("Check passport: Bo Eriksson");
  expect(server.calls.map(({ args, name }) => [name, args.travellerId])).toEqual([
    [OPEN, "t-1"],
    [DECIDE, "t-1"],
    [OPEN, "t-2"],
  ]);
});

test("A passport marked Received by hand shows no check, and can still be opened for one", async () => {
  const page = await openRecord(
    [row("t-3", "Cy Eriksson", { hasPassportScan: false, passportCheckStatus: "none" })],
    "t-3"
  );
  expect(drawerFacts(page)).not.toHaveProperty("Details Check");
  expect(await drawerActions(page)).toContain("Check details");
  server.onCall = () => ({ ...DETAILS, fields: {}, revision: 0 });
  await runDrawerAction(page, "Check details");
  await until(() => openedDialog(page)?.includes("no passport scan or details to check yet"));
  // One Escape closes the check and leaves the record open.
  await press("Escape");
  await until(() => openedDialog(page) === null);
  expect([openedDialog(page), page.heading()]).toEqual([null, "Cy Eriksson"]);
});

test("Someone whose passport access is blank sees neither the check nor a way to it", async () => {
  const page = await openRecord([row("t-4", "Di Eriksson", { passportCheckStatus: "" })], "t-4");
  expect(drawerFacts(page)).not.toHaveProperty("Details Check");
  expect(await drawerActions(page)).not.toContain("Check details");
});

test("A deep-linked passport opens before the list arrives, and the list that arrives is used", async () => {
  server.pages = { "crm/travellers:listPage": "loading" };
  server.reads = {
    "crm/travellers:getListRow": ({ travellerId }) =>
      ROWS.find((one) => one.id === travellerId) ?? null,
  };
  server.onCall = (name, { travellerId }) => {
    if (name === OPEN) {
      const { fullName } = ROWS.find(({ id }) => id === travellerId);
      return { ...DETAILS, fullName, travellerId };
    }
    return { revision: 8, status: "verified" };
  };
  const page = await openListPage({
    path: "/portal/passport",
    roles: ["Admin"],
    search: "?open=passport&id=t-1",
    view: "passport",
  });
  expect(page.heading()).toBe("Anna Maria Eriksson");
  await runDrawerAction(page, "Check details");
  await until(() => page.button("Mark verified"));
  // The list arrives while the record and its check are open.
  server.pages["crm/travellers:listPage"] = ROWS;
  await act(() => page.redraw());
  await click(page.button("Mark verified"));
  await until(() => page.button("Check next traveller"));
  expect(openedDialog(page)).toContain("Anna Maria Eriksson is marked verified.");
  await click(page.button("Check next traveller"));
  await until(() => page.button("Mark verified"));
  expect(openedDialog(page)).toContain("Check passport: Bo Eriksson");
  expect(server.calls.map(({ args, name }) => [name, args.travellerId])).toEqual([
    [OPEN, "t-1"],
    [DECIDE, "t-1"],
    [OPEN, "t-2"],
  ]);
});
