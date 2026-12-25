import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { act } from "react";
import {
  click,
  closePage,
  closeTestBrowser,
  drawerText,
  endPage,
  openListPage,
  openTestBrowser,
  press,
  server,
  until,
} from "../record/recordListTestPage";

const PROFILES = "crm/externalTourManagerProfiles";
const PROFILE_LINK = "?open=externalTourManager&id=profile-meera";
const NEW_LINK = "?open=externalTourManager&id=new";
const SERIES = [
  { batchCode: "B01", batchReference: "JC-1 / B01", id: "batch-a", travelStartDate: "" },
  { batchCode: "B02", batchReference: "JC-1 / B02", id: "batch-b", travelStartDate: "" },
];

const profile = (fields) => ({
  active: true,
  appAccess: { onboarding: "not_started", status: "none" },
  canManage: true,
  createdAt: 1,
  destinations: ["Bali"],
  email: "meera.external@example.test",
  experienceSummary: "",
  experienceYears: null,
  id: "profile-meera",
  name: "Meera Iyer",
  phone: "",
  reportedPastTours: null,
  reportedPastToursNote: "",
  reportedPastToursSource: "staff_recorded",
  updatedAt: 1,
  ...fields,
});

function serve(rows, canManage = true) {
  server.pages = {
    "crm/jobCards:listTravelBatches": SERIES,
    "crm/postTourFeedback:listJobs": [{ destination: "Bali", jobCardId: "jc-1", jobCode: "JC-1" }],
    [`${PROFILES}:list`]: rows,
  };
  server.reads = {
    [`${PROFILES}:get`]: ({ profileId }) => rows.find(({ id }) => id === profileId) ?? null,
    [`${PROFILES}:getAccess`]: () => ({ canManage }),
  };
}

const openPage = (search = "") =>
  openListPage({
    ownPage: () => import("./ExternalTourManagersWorkspace"),
    path: "/portal/external-tour-managers",
    roles: ["Operations Head"],
    search,
    view: "external-tour-managers",
  });

function setValue(field, value) {
  const prototype = Object.getPrototypeOf(field);
  return act(() => {
    Object.getOwnPropertyDescriptor(prototype, "value").set.call(field, value);
    field.dispatchEvent(new Event(field.matches("select") ? "change" : "input", { bubbles: true }));
  });
}

const accessSwitch = (page) => page.drawer().querySelector('[role="switch"]');
const nameField = (page) => page.drawer().querySelector("form input");
const isLoadMore = (button) => button.textContent === "Load more";
const question = () => document.querySelector('[role="alertdialog"]');
const openId = () => new URLSearchParams(window.location.search).get("id");

beforeAll(openTestBrowser);
afterAll(closeTestBrowser);
beforeEach(() => {
  serve([profile()]);
  server.onCall = () => undefined;
  window.localStorage.clear();
});
afterEach(endPage);

describe("App and CRM access on an external tour manager profile", () => {
  test("is off by default and turning it on grants access from the profile", async () => {
    const page = await openPage(PROFILE_LINK);
    expect(accessSwitch(page).getAttribute("aria-checked")).toBe("false");
    expect(drawerText(page)).toContain("cannot sign in to the app or the CRM");
    await click(accessSwitch(page));
    expect(server.calls).toEqual([
      { args: { enabled: true, profileId: "profile-meera" }, name: `${PROFILES}:setAppAccess` },
    ]);
  });

  test("turning it off asks first, then switches it off", async () => {
    serve([profile({ appAccess: { onboarding: "ready", status: "enabled" } })]);
    const page = await openPage(PROFILE_LINK);
    expect(accessSwitch(page).getAttribute("aria-checked")).toBe("true");
    expect(drawerText(page)).toContain("see only the Job Cards they are assigned to");
    await click(accessSwitch(page));
    expect(server.calls).toEqual([]);
    await click(page.button("Keep access"));
    expect(server.calls).toEqual([]);
    await click(accessSwitch(page));
    await click(page.button("Turn off access"));
    expect(server.calls).toEqual([
      { args: { enabled: false, profileId: "profile-meera" }, name: `${PROFILES}:setAppAccess` },
    ]);
  });

  test("offers a resend while setup is pending and needs an email to start", async () => {
    serve([profile({ appAccess: { onboarding: "pending", status: "enabled" } })]);
    const pending = await openPage(PROFILE_LINK);
    await click(pending.button("Resend setup email"));
    expect(server.calls.at(-1).args).toEqual({ enabled: true, profileId: "profile-meera" });
    await closePage();
    serve([profile({ email: "" })]);
    const noEmail = await openPage(PROFILE_LINK);
    expect(accessSwitch(noEmail).disabled).toBe(true);
    expect(drawerText(noEmail)).toContain("Add an email to the profile first");
  });

  test("is hidden from people who can only read profiles", async () => {
    serve([profile({ canManage: false })], false);
    const page = await openPage(PROFILE_LINK);
    expect(page.heading()).toBe("Meera Iyer");
    expect(accessSwitch(page)).toBeNull();
    expect(drawerText(page)).not.toContain("App and CRM access");
    expect(page.button("Edit profile")).toBeUndefined();
  });
});

test("Assigning to a Job Card in series requires choosing the series", async () => {
  const page = await openPage(PROFILE_LINK);
  const select = (prompt) =>
    [...page.drawer().querySelectorAll("select")].find((item) => item.textContent.includes(prompt));
  await setValue(select("Choose a Job Card"), "jc-1");
  expect(select("Choose the series they lead").required).toBe(true);
  await setValue(select("Choose the series they lead"), "batch-b");
  await click(page.button("Add assignment"));
  expect(server.calls).toEqual([
    {
      args: {
        externalProfileId: "profile-meera",
        jobCardId: "jc-1",
        name: "Meera Iyer",
        travelBatchId: "batch-b",
      },
      name: "crm/ops:createTourManager",
    },
  ]);
});

test("Load more under the unlinked assignments counts only those the list offers", async () => {
  const assignment = (id, fields) => ({ id, jobCode: `JC-${id}`, name: `Guide ${id}`, ...fields });
  const linked = [assignment("1", { staffId: "s1" }), assignment("2", { externalProfileId: "p2" })];
  let loads = 0;
  const answer = (results) => ({
    loadMore: () => {
      loads += 1;
    },
    results,
    status: "CanLoadMore",
  });
  server.pages["crm/ops:listTourManagers"] = answer(linked);
  const page = await openPage(PROFILE_LINK);
  const form = () =>
    [...page.drawer().querySelectorAll("details form")].find((item) =>
      item.textContent.includes("Unlinked assignment")
    );
  const more = () => [...form().querySelectorAll("button")].find(isLoadMore);
  const count = () => form().querySelector('[role="status"]').textContent;
  expect(count()).toBe("0 unlinked assignments loaded so far");
  await click(more());
  // The next page brought only rows the form hides, so it carries on.
  const before = loads;
  server.pages["crm/ops:listTourManagers"] = answer([
    ...linked,
    assignment("3", { staffId: "s3" }),
  ]);
  await act(() => page.redraw());
  expect(loads).toBeGreaterThan(before);
  server.pages["crm/ops:listTourManagers"] = answer([...linked, assignment("4")]);
  await act(() => page.redraw());
  expect(count()).toBe("1 unlinked assignment loaded so far");
  expect(form().querySelectorAll("option")).toHaveLength(2);
});

test("The list names app access and offers Add profile only to people who manage profiles", async () => {
  const headers = (page) => [...page.main.querySelectorAll("th")].map((cell) => cell.textContent);
  const manager = await openPage();
  expect(manager.drawer()).toBeNull();
  expect(headers(manager)).toContain("App access");
  expect(manager.button("Add profile")).toBeDefined();
  await closePage();
  serve([profile({ canManage: false })], false);
  const reader = await openPage();
  expect(headers(reader)).not.toContain("App access");
  expect(reader.button("Add profile")).toBeUndefined();
  await closePage();
  const shared = await openPage(NEW_LINK);
  expect(shared.heading()).toBe("This profile is not available");
  expect(nameField(shared)).toBeNull();
});

describe("the form in the drawer", () => {
  test("adds a profile and then shows it, with nothing left to ask about", async () => {
    const page = await openPage();
    await click(page.button("Add profile"));
    expect(page.heading()).toBe("Add external tour manager");
    expect(openId()).toBe("new");
    server.onCall = async () => {
      serve([profile(), profile({ id: "profile-dev", name: "Dev Nair" })]);
      await act(() => page.redraw());
      return { id: "profile-dev" };
    };
    await setValue(nameField(page), "Dev Nair");
    await click(page.button("Save profile"));
    expect(server.calls).toHaveLength(1);
    expect(server.calls[0]).toMatchObject({
      args: { destinations: [], experienceYears: null, name: "Dev Nair" },
      name: `${PROFILES}:create`,
    });
    expect(openId()).toBe("profile-dev");
    expect(page.heading()).toBe("Dev Nair");
    expect(document.body.textContent).toContain("Profile saved.");
    expect(page.drawer().contains(document.activeElement)).toBe(true);
    await press("Escape");
    expect(question()).toBeNull();
    await until(() => !page.drawer());
    expect(document.activeElement).toBe(page.opener("profile-dev"));
  });

  test("saves a change and returns to the record with the focus in it", async () => {
    const page = await openPage(PROFILE_LINK);
    await click(page.button("Edit profile"));
    expect(page.heading()).toBe("Edit Meera Iyer");
    expect(page.drawer().contains(document.activeElement)).toBe(true);
    server.onCall = () => ({ id: "profile-meera" });
    await setValue(nameField(page), "Meera I. Iyer");
    await click(page.button("Save profile"));
    expect(server.calls).toHaveLength(1);
    expect(server.calls[0]).toMatchObject({
      args: {
        active: true,
        name: "Meera I. Iyer",
        profileId: "profile-meera",
        seen: { name: "Meera Iyer" },
      },
      name: `${PROFILES}:update`,
    });
    expect(page.heading()).toBe("Meera Iyer");
    expect(page.button("Edit profile")).toBeDefined();
    expect(page.drawer().contains(document.activeElement)).toBe(true);
  });

  test("says that there was nothing to save", async () => {
    const page = await openPage(PROFILE_LINK);
    await click(page.button("Edit profile"));
    await click(page.button("Save profile"));
    expect(server.calls).toHaveLength(0);
    expect(document.body.textContent).toContain("No changes to save.");
    expect(document.body.textContent).not.toContain("Profile saved.");
  });

  test("keeps what was typed when a save fails, and asks before closing loses it", async () => {
    const page = await openPage(PROFILE_LINK);
    await click(page.button("Edit profile"));
    server.onCall = () => Promise.reject(new Error("offline"));
    await setValue(nameField(page), "Typed name");
    await click(page.button("Save profile"));
    expect(page.drawer().querySelector('[role="alert"]').textContent).toBe(
      "The profile could not be saved. Your details are still here. Try again."
    );
    await click(page.button("Close profile"));
    await until(question);
    expect(question().textContent).toContain("Discard changes?");
    await click(page.button("Keep editing", question()));
    await until(() => !question());
    expect(nameField(page).value).toBe("Typed name");
    // Cancel is the button that gives the changes up.
    await click(page.button("Cancel"));
    expect(question()).toBeNull();
    expect(page.heading()).toBe("Meera Iyer");
  });
});
