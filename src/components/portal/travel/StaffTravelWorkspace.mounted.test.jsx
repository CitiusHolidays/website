import { afterAll, afterEach, beforeAll, beforeEach, expect, setSystemTime, test } from "bun:test";
import { ConvexError } from "convex/values";
import { act } from "react";
import {
  click,
  closeTestBrowser,
  drawerActions,
  drawerText,
  endPage,
  openListPage,
  openTestBrowser,
  press,
  runDrawerAction,
  server,
  settle,
  until,
} from "../record/recordListTestPage";

const REFERENCE_DATE = "2026-11-05";
const TRAVEL = "crm/staffTravel";

function trip(id, personName, startDate, endDate, extra = {}) {
  return {
    canManage: true,
    createdAt: 1,
    destination: `${personName} destination`,
    endDate,
    id,
    isCurrent: startDate <= REFERENCE_DATE && endDate >= REFERENCE_DATE,
    jobCardId: null,
    jobCode: "",
    personName,
    staffId: `staff-${id}`,
    startDate,
    status: "planned",
    updatedAt: 1,
    ...extra,
  };
}

const ownTrips = [
  trip("old", "Asha Rao", "2026-10-02", "2026-10-04"),
  trip("dropped", "Asha Rao", "2026-11-20", "2026-11-21", { status: "cancelled" }),
  trip("next", "Asha Rao", "2026-11-07", "2026-11-08"),
];
const teamTrips = [
  trip("later", "Farhan Qureshi", "2026-11-22", "2026-11-24"),
  trip("now", "Nikhil Joshi", "2026-11-03", "2026-11-09"),
  trip("soon", "Esha Banerjee", "2026-11-08", "2026-11-10"),
  trip("edge", "Bhavesh Mehta", "2026-11-12", "2026-11-13", { canManage: false }),
];

function serve(team = teamTrips, access = { canManageOthers: true, staffId: "staff-hr" }) {
  server.pages = {
    [`${TRAVEL}:list`]: team,
    [`${TRAVEL}:listMine`]: ownTrips,
    [`${TRAVEL}:listPeople`]: [
      { id: "staff-asha", name: "Asha Rao" },
      { id: "staff-bina", name: "Bina Shah" },
    ],
  };
  server.reads = {
    [`${TRAVEL}:getAccess`]: () => access,
    [`${TRAVEL}:getListRow`]: ({ travelId }) => team.find(({ id }) => id === travelId) ?? null,
  };
}

const openPage = (search = "") =>
  openListPage({
    ownPage: () => import("./StaffTravelWorkspace"),
    path: "/portal/travel-schedule",
    roles: ["HR"],
    search,
    view: "travel-schedule",
  });

beforeAll(() => {
  openTestBrowser();
  globalThis.ResizeObserver = class {
    disconnect = () => undefined;
    observe = () => undefined;
    unobserve = () => undefined;
  };
  setSystemTime(new Date(`${REFERENCE_DATE}T12:00:00`));
});
afterAll(() => {
  setSystemTime();
  closeTestBrowser();
});
beforeEach(() => {
  serve();
  server.onCall = () => undefined;
  window.localStorage.clear();
});
afterEach(endPage);

function field(page, label) {
  const match = [...page.drawer().querySelectorAll("label")].find((item) =>
    item.textContent.trim().startsWith(label)
  );
  return document.getElementById(match.htmlFor);
}

async function type(input, value) {
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function choose(page, label, option) {
  await click(field(page, label));
  const options = () => [...document.querySelectorAll('[role="option"]')];
  await until(() => options().length > 0);
  await click(options().find((candidate) => candidate.textContent.trim() === option));
}

/** Person and when, in the order the table lists them. */
const tableRows = (page) =>
  [...page.main.querySelectorAll("tbody tr")].map((row) => [
    row.querySelector('[data-kind="identity"]').textContent,
    row.querySelector('[data-kind="status"]').textContent,
  ]);
const question = () => document.querySelector('[role="alertdialog"]');
const openId = () => new URLSearchParams(window.location.search).get("id");

test("Lists who is away now, then the coming trips by date, with one primary action", async () => {
  const page = await openPage();
  expect(tableRows(page)).toEqual([
    ["Nikhil Joshi", "Travelling now"],
    ["Esha Banerjee", "Next 7 days"],
    ["Bhavesh Mehta", "Next 7 days"],
    ["Farhan Qureshi", "Later"],
  ]);
  const primaries = [...page.main.querySelectorAll(".portal-primary-btn")];
  expect(primaries.map((item) => item.textContent.trim())).toEqual(["Add travel"]);
  expect(page.button("Team travel").getAttribute("aria-pressed")).toBe("true");
  expect(page.drawer()).toBeNull();
});

test("My trips puts past and cancelled trips last, and a cancelled trip cannot be changed", async () => {
  const page = await openPage();
  await click(page.button("My trips"));
  expect(tableRows(page)).toEqual([
    ["Asha Rao", "Next 7 days"],
    ["Asha Rao", "Cancelled"],
    ["Asha Rao", "Past trip"],
  ]);
  await click(page.opener("dropped"));
  expect(drawerText(page)).toContain("Cancelled");
  expect(await drawerActions(page)).toEqual([]);
  // A past trip can still be corrected.
  await click(page.opener("old"));
  expect(await drawerActions(page)).toEqual(["Edit trip", "Cancel trip"]);
});

test("An open trip stays when the list is switched, and takes its place in the list that has it", async () => {
  const page = await openPage("?open=trip&id=soon");
  expect(drawerText(page)).toContain("2 of 4");
  expect(drawerText(page)).toContain("08/11/2026 to 10/11/2026");
  await click(page.button("My trips"));
  expect(page.heading()).toBe("Esha Banerjee");
  expect(drawerText(page)).not.toContain(" of ");
  await click(page.opener("next"));
  expect(page.heading()).toBe("Asha Rao");
  expect(drawerText(page)).toContain("1 of 3");
});

test("Cancelling asks first and changes nothing until it is confirmed", async () => {
  const page = await openPage("?open=trip&id=soon");
  await runDrawerAction(page, "Cancel trip");
  await until(question);
  expect(question().textContent).toContain("Cancel this trip? It leaves team travel.");
  expect(document.activeElement.textContent).toBe("Keep trip");
  await click(page.button("Keep trip"));
  await until(() => !question());
  expect(server.calls).toEqual([]);
  expect(page.heading()).toBe("Esha Banerjee");

  server.onCall = () => Promise.reject(new Error("offline"));
  await runDrawerAction(page, "Cancel trip");
  await until(question);
  await click(page.button("Cancel trip", question()));
  await until(() => question().textContent.includes("could not"));
  expect(question().textContent).toContain("Travel could not be cancelled. Try again.");

  server.onCall = async () => {
    serve(teamTrips.filter(({ id }) => id !== "soon"));
    await act(() => page.redraw());
  };
  await click(page.button("Cancel trip", question()));
  expect(server.calls.at(-1)).toEqual({ args: { travelId: "soon" }, name: `${TRAVEL}:cancel` });
  await until(() => !(page.drawer() || question()));
  expect(document.body.textContent).toContain("Trip cancelled.");
  expect(openId()).toBeNull();
  expect(tableRows(page)).toHaveLength(3);
});

test("Asks before another trip replaces a form with unsaved changes", async () => {
  const page = await openPage("?open=trip&id=now");
  await click(page.button("Edit trip"));
  expect(page.heading()).toBe("Edit Nikhil Joshi's trip");
  await click(page.opener("soon"));
  expect(question()).toBeNull();
  expect(page.heading()).toBe("Esha Banerjee");

  await click(page.button("Edit trip"));
  await type(field(page, "Destination"), "Goa");
  await click(page.opener("later"));
  await until(question);
  expect(question().textContent).toContain("Discard changes?");
  await click(page.button("Keep editing", question()));
  await until(() => !question());
  expect(field(page, "Destination").value).toBe("Goa");

  await click(page.opener("later"));
  await until(question);
  await click(page.button("Discard changes", question()));
  await until(() => page.heading() === "Farhan Qureshi");
  expect(page.drawer().querySelector("form")).toBeNull();
  expect(server.calls).toEqual([]);
});

test("Changes given up are not asked about again while the drawer is still leaving", async () => {
  const { prototype } = window.Element;
  prototype.getAnimations = () => [{ finished: new Promise(() => undefined) }];
  try {
    const page = await openPage();
    await click(page.opener("now"));
    await click(page.button("Edit trip"));
    await type(field(page, "Destination"), "Goa");
    await click(page.button("Close trip"));
    await until(question);
    await click(page.button("Discard changes", question()));
    await until(() => openId() === null);
    // The drawer is still on screen, with its form.
    expect(page.drawer().querySelector("form")).not.toBeNull();
    await click(page.button("Add travel"));
    await until(() => openId() === "new");
    expect(page.heading()).toBe("Add travel");
    expect(field(page, "Destination").value).toBe("");
  } finally {
    Reflect.deleteProperty(prototype, "getAnimations");
  }
});

test("Does not send a return date before the departure date", async () => {
  const page = await openPage("?open=trip&id=now");
  await click(page.button("Edit trip"));
  await type(field(page, "Through"), "01/11/2026");
  expect(drawerText(page)).toContain("This is before the From date.");
  await click(page.button("Save travel"));
  expect(server.calls).toEqual([]);
  expect(document.activeElement).toBe(field(page, "Through"));
  // This button gives the changes up without a question.
  await click(page.button("Close without saving"));
  expect(question()).toBeNull();
  expect(page.heading()).toBe("Nikhil Joshi");
});

test("A trip someone else changed meanwhile: their value shows, mine stays, and Save keeps it", async () => {
  serve([trip("mine", "Asha Rao", "2026-11-03", "2026-11-09")]);
  const message = "“Destination” is now Leh and “Through” is now 12/11/2026.";
  server.onCall = async () => ({
    changedMeanwhile: { message, now: { destination: "Leh", endDate: "2026-11-12" } },
  });
  const page = await openPage("?open=trip&id=mine");
  await click(page.button("Edit trip"));
  await type(field(page, "Destination"), "Goa");
  await click(page.button("Save travel"));
  expect(page.drawer().querySelector('[role="alert"]').textContent).toBe(message);
  expect(field(page, "Destination").value).toBe("Goa");
  expect(field(page, "Through").value).toBe("12/11/2026");
  server.onCall = async () => ({ id: "mine" });
  await click(page.button("Save travel"));
  expect(server.calls.at(-1).args).toMatchObject({
    destination: "Goa",
    endDate: "2026-11-12",
    seen: { destination: "Leh" },
  });
  expect(page.button("Save travel")).toBeUndefined();
});

test("Saving a trip whose Job Card is hidden leaves that link alone", async () => {
  serve([
    trip("hidden", "Asha Rao", "2026-11-03", "2026-11-09", { jobCardHidden: true }),
    trip("none", "Bina Shah", "2026-11-03", "2026-11-09"),
  ]);
  server.pages[`${TRAVEL}:listJobOptions`] = [
    { destination: "Goa", jobCardId: "job-1", jobCode: "JC-1" },
  ];
  // The page closes the form on a saved trip.
  server.onCall = async () => ({ id: "hidden" });
  const page = await openPage("?open=trip&id=hidden");
  expect(page.main.querySelector("tbody").textContent.split("Not shown to you")).toHaveLength(2);
  expect(drawerText(page)).toContain("Not shown to you");
  expect(drawerText(page)).not.toContain("No Job Card");
  await click(page.button("Edit trip"));
  expect(field(page, "Job Card").textContent).toBe("Not shown to you");
  await type(field(page, "Through"), "10/11/2026");
  await click(page.button("Save travel"));
  expect(server.calls.at(-1)).toEqual({
    args: {
      answersClash: true,
      destination: "Asha Rao destination",
      endDate: "2026-11-10",
      seen: { endDate: "2026-11-09", startDate: "2026-11-03" },
      startDate: "2026-11-03",
      travelId: "hidden",
    },
    name: `${TRAVEL}:update`,
  });

  // Another Job Card replaces it; taking it off is not offered.
  await click(page.button("Edit trip"));
  await click(field(page, "Job Card"));
  const options = () => [...document.querySelectorAll('[role="option"]')];
  await until(() => options().length > 0);
  expect(options().map((option) => option.textContent.trim())).toEqual([
    "Not shown to you",
    "JC-1 · Goa",
  ]);
  await click(options()[1]);
  await click(page.button("Save travel"));
  expect(server.calls.at(-1).args).toMatchObject({ jobCardId: "job-1", travelId: "hidden" });

  await click(page.opener("none"));
  expect(drawerText(page)).toContain("No Job Card");
  await click(page.button("Edit trip"));
  expect(field(page, "Job Card").textContent).toBe("No Job Card");
});

test("Saving a trip without a change writes nothing and says so", async () => {
  const page = await openPage("?open=trip&id=now");
  await click(page.button("Edit trip"));
  const before = server.calls.length;
  await click(page.button("Save travel"));
  expect(server.calls).toHaveLength(before);
  expect(page.button("Edit trip")).toBeDefined();
  await until(() => document.body.textContent.includes("No changes to save."));
  expect(document.body.textContent).toContain("No changes to save.");
  expect(document.body.textContent).not.toContain("Travel saved.");
});

test("Only someone with a staff record may add a trip", async () => {
  serve(teamTrips, { canManageOthers: false, staffId: null });
  const page = await openPage("?open=trip&id=new");
  expect(page.heading()).toBe("This trip is not available");
  expect(page.drawer().querySelector("form")).toBeNull();
  expect(page.button("Add travel")).toBeUndefined();
});

test("U11: keeps the chosen person fixed while saving and restores the draft after a failure", async () => {
  const page = await openPage();
  await click(page.button("Add travel"));
  expect(page.heading()).toBe("Add travel");
  expect(openId()).toBe("new");
  expect(page.drawer().contains(document.activeElement)).toBe(true);

  await choose(page, "Person", "Bina Shah");
  await type(field(page, "Destination"), "Goa");
  await type(field(page, "From"), "20/11/2026");
  await type(field(page, "Through"), "22/11/2026");

  let rejectSave;
  server.onCall = () =>
    new Promise((_resolve, reject) => {
      rejectSave = reject;
    });
  await click(page.button("Save travel"));
  const person = field(page, "Person");
  expect(person.matches(":disabled")).toBe(true);
  expect(page.button("Close without saving").disabled).toBe(true);
  // Nothing closes while a save runs.
  await press("Escape");
  expect(page.heading()).toBe("Add travel");

  await act(async () => rejectSave(new ConvexError("Travel overlaps another trip.")));
  await settle();
  expect(page.drawer().querySelector('[role="alert"]').textContent).toBe(
    "Travel overlaps another trip."
  );
  expect(person.matches(":disabled")).toBe(false);
  expect(person.textContent).toBe("Bina Shah");
  expect(field(page, "Destination").value).toBe("Goa");

  await click(page.button("Save travel"));
  await act(async () => rejectSave(new ConvexError("FORBIDDEN")));
  await settle();
  expect(page.drawer().querySelector('[role="alert"]').textContent).toBe(
    "You do not have access to change this. Ask Operations or an Admin."
  );

  server.onCall = async () => {
    serve([...teamTrips, trip("travel-1", "Bina Shah", "2026-11-20", "2026-11-22")]);
    await act(() => page.redraw());
    return { id: "travel-1" };
  };
  await click(page.button("Save travel"));
  expect(server.calls.at(-1)).toEqual({
    args: {
      destination: "Goa",
      endDate: "2026-11-22",
      jobCardId: "",
      staffId: "staff-bina",
      startDate: "2026-11-20",
    },
    name: `${TRAVEL}:create`,
  });
  expect(question()).toBeNull();
  expect(openId()).toBe("travel-1");
  expect(page.heading()).toBe("Bina Shah");
  expect(document.body.textContent).toContain("Travel saved.");
  expect(page.drawer().contains(document.activeElement)).toBe(true);
  await press("Escape");
  await until(() => !page.drawer());
  expect(document.activeElement).toBe(page.opener("travel-1"));
});
