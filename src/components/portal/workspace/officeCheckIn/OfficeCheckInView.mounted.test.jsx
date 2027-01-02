import { afterAll, beforeAll, beforeEach, describe, expect, jest, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { act } from "react";
import { until } from "../../portalTestWaits";
import { findButton, installPortalDom, typeInto } from "./officeCheckInTestHarness";

const dom = installPortalDom("https://citiusholidays.com/portal/office-check-in");

let createRoot;
let OfficeCheckInView;
let PortalConfirmProvider;
let state;
const review = mock(async () => null);
const correctTimes = mock(async () => null);
const recordManualEntry = mock(async () => "officeCheckIns_new");
const deleteCheckIn = mock(async () => ({ mode: "erase" }));
const chooseAwayReason = mock(async () => null);
const toastSuccess = mock(() => undefined);
const fetchMock = mock(async () => Response.json({ ok: true, replayed: false }));
const watchPosition = mock(() => undefined);
const clearWatch = mock(() => undefined);
/** The device stamps each reading as it is taken, so the fixture's reading is fresh. */
const READING_AT = Date.now();
const originalFetch = globalThis.fetch;
const originalNavigator = globalThis.navigator;

function verification(outcome, reason) {
  return {
    enforcementMode: "report_only",
    evaluatedAt: 1,
    network: { outcome, reason },
    outcome,
    requirement: "network",
    wouldBlock: outcome !== "pass",
  };
}

function checkIn(staffId, overrides = {}) {
  return {
    _creationTime: 1,
    _id: `officeCheckIns_${staffId}`,
    admission: "admitted",
    clockIn: verification("pass", "matched_office"),
    clockInAt: Date.UTC(2026, 10, 5, 3, 45),
    createdAt: 1,
    officeId: "offices_1",
    source: "self",
    staffId,
    status: "open",
    updatedAt: 1,
    workDate: "2026-11-05",
    ...overrides,
  };
}

function myStatus(overrides = {}) {
  const sessions = overrides.sessions ?? (overrides.today ? [overrides.today] : []);
  return {
    canOversee: false,
    deletion: null,
    hasOpenSession: sessions.some((session) => session.status === "open"),
    hasStaffProfile: true,
    office: { active: true, city: "Pune", id: "offices_1", name: "Pune office" },
    openFromEarlierDay: null,
    rule: {
      configured: true,
      enforcementMode: "report_only",
      needsLocation: false,
      requirement: "network",
    },
    serverNow: Date.now(),
    sessions,
    timeZone: "Asia/Kolkata",
    today: sessions[0] ?? null,
    workDate: "2026-11-05",
    ...overrides,
  };
}

/** `sessions` is newest first, like the server; `checkIn` is the newest. */
function teamRow(staffId, name, record, earlier = []) {
  const sessions = record ? [record, ...earlier] : [];
  return {
    canReview: true,
    checkIn: record,
    department: "Sales",
    name,
    officeId: "offices_1",
    officeName: "Pune office",
    sessions,
    staffId,
    timeZone: "Asia/Kolkata",
  };
}

function team() {
  return {
    offices: [{ id: "offices_1", name: "Pune office", timeZone: "Asia/Kolkata" }],
    rows: [
      teamRow("staff_asha", "Asha Rao", checkIn("staff_asha")),
      teamRow(
        "staff_vikram",
        "Vikram Shah",
        checkIn("staff_vikram", {
          admission: "pending_review",
          clockIn: verification("fail", "outside_allowlist"),
        })
      ),
      teamRow(
        "staff_meera",
        "Meera Iyer",
        checkIn("staff_meera", { clockOutAt: Date.UTC(2026, 10, 5, 12, 30), status: "closed" })
      ),
      teamRow("staff_dev", "Dev Patel", null),
      teamRow(
        "staff_rhea",
        "Rhea Kapoor",
        checkIn("staff_rhea", {
          awayReason: "on_tour",
          clockIn: verification("fail", "outside_allowlist"),
        })
      ),
    ],
    truncated: false,
    workDate: "2026-11-05",
  };
}

const MUTATIONS = {
  "crm/officeCheckIns:chooseAwayReason": chooseAwayReason,
  "crm/officeCheckIns:correctTimes": correctTimes,
  "crm/officeCheckIns:deleteCheckIn": deleteCheckIn,
  "crm/officeCheckIns:recordManualEntry": recordManualEntry,
  "crm/officeCheckIns:review": review,
};

beforeAll(async () => {
  mock.module("convex/react", () => ({
    useMutation: (reference) => MUTATIONS[getFunctionName(reference)] ?? mock(async () => null),
    usePaginatedQuery: () => ({ loadMore: () => undefined, results: [], status: "Exhausted" }),
    useQuery: (reference, args) => {
      if (args === "skip") {
        return;
      }
      switch (getFunctionName(reference)) {
        case "crm/officeCheckIns:myStatus":
          state.statusReferenceNow = args?.referenceNow ?? null;
          return state.status;
        case "crm/officeCheckIns:teamDay":
          return state.team;
        case "crm/officeCheckIns:history":
          return [];
        case "crm/officeCheckInAdmin:overview":
          state.overviewReads += 1;
          return state.overview;
        default:
          return;
      }
    },
  }));
  mock.module("@/components/portal/PortalToast", () => ({
    usePortalToast: () => ({ error: () => undefined, success: toastSuccess }),
  }));
  globalThis.fetch = fetchMock;
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { geolocation: { clearWatch, watchPosition }, userAgent: "bun-test" },
  });
  ({ createRoot } = await import("react-dom/client"));
  ({ OfficeCheckInView } = await import("./OfficeCheckInView"));
  ({ PortalConfirmProvider } = await import("@/components/portal/PortalConfirmDialog"));
});

beforeEach(() => {
  state = {
    overview: { offices: [], recentAudit: [], staff: [], unmatchedNetworks: [] },
    overviewReads: 0,
    status: myStatus(),
    statusReferenceNow: null,
    team: { ...team(), rows: [] },
  };
  for (const fn of [
    chooseAwayReason,
    review,
    correctTimes,
    recordManualEntry,
    deleteCheckIn,
    toastSuccess,
    fetchMock,
  ]) {
    fn.mockClear();
  }
  watchPosition.mockReset();
  clearWatch.mockReset();
  document.body.innerHTML = "";
});

afterAll(() => {
  globalThis.fetch = originalFetch;
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: originalNavigator });
  mock.restore();
  dom.window.close();
});

async function mount({ admin = false, canFetch = true } = {}) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  let props = { admin, canFetch };
  const has = (permission) => props.admin && permission === "manage:staff";
  const element = () => (
    <PortalConfirmProvider>
      <OfficeCheckInView
        access={{ roles: ["Sales"] }}
        allowed
        canFetch={props.canFetch}
        has={has}
      />
    </PortalConfirmProvider>
  );
  await act(async () => root.render(element()));
  return {
    container,
    rerender: async (next = {}) => {
      props = { ...props, ...next };
      await act(async () => root.render(element()));
    },
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

async function press(button) {
  await act(() => {
    button.click();
  });
  await act(async () => {
    await Promise.resolve();
  });
}

/** Lets a press that reads the location and then saves run to the end. */
async function settle() {
  await act(async () => {
    // Four microtask turns: the location callback, its promise, the save, and its settle.
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

function givePosition() {
  watchPosition.mockImplementation((success) =>
    success({
      coords: { accuracy: 18, latitude: 19.076_001, longitude: 72.877_656 },
      timestamp: READING_AT,
    })
  );
}

const SHARED_POINT = {
  accuracyMeters: 18,
  capturedAt: Date.UTC(2026, 10, 5, 6, 30),
  latitude: 19.076_001,
  longitude: 72.877_656,
};

function postedBody() {
  const [, init] = fetchMock.mock.calls[0];
  return JSON.parse(init.body);
}

describe("Office check-in: my day", () => {
  test("Clock in without a location rule sends not_requested, a press id and no IP", async () => {
    const view = await mount();
    expect(view.container.textContent).toContain(
      "This office checks that you're on the office internet."
    );
    expect(view.container.textContent).toContain("Nothing is blocked during the pilot.");

    await press(findButton(view.container, "Clock in"));

    expect(watchPosition).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/portal/office-check-in");
    const body = postedBody();
    expect(body).toEqual({
      action: "clock_in",
      location: { kind: "not_requested" },
      pressId: expect.any(String),
    });
    expect(Object.keys(body)).not.toContain("ip");
    expect(view.container.querySelector('[role="status"][aria-live="polite"]').textContent).toBe(
      "Clock-in recorded."
    );
    await view.unmount();
  });

  test("Asks for location only on the press, when the rule needs it", async () => {
    state.status = myStatus({
      rule: {
        configured: true,
        enforcementMode: "enforce",
        needsLocation: true,
        requirement: "network_and_geofence",
      },
    });
    watchPosition.mockImplementation((success) =>
      success({
        coords: { accuracy: 12, latitude: 18.52, longitude: 73.85 },
        timestamp: READING_AT,
      })
    );
    const view = await mount();

    expect(watchPosition).not.toHaveBeenCalled();
    expect(view.container.textContent).toContain(
      "Your browser asks for your location once, when you press the button."
    );
    expect(view.container.textContent).toContain("a manager reviews it before it counts");

    await press(findButton(view.container, "Clock in"));

    expect(watchPosition).toHaveBeenCalledTimes(1);
    expect(postedBody()).toEqual({
      action: "clock_in",
      location: {
        accuracyMeters: 12,
        capturedAt: READING_AT,
        kind: "position",
        latitude: 18.52,
        longitude: 73.85,
        readAt: expect.any(Number),
      },
      pressId: expect.any(String),
    });
    await view.unmount();
  });

  test("Keeps the busy Clock in button focusable and ignores a repeat press", async () => {
    state.status = myStatus({
      rule: {
        configured: true,
        enforcementMode: "report_only",
        needsLocation: true,
        requirement: "geofence",
      },
    });
    let answer;
    watchPosition.mockImplementation((_success, error) => {
      answer = error;
    });
    const view = await mount();
    const button = findButton(view.container, "Clock in");
    expect(document.getElementById(button.getAttribute("aria-describedby")).textContent).toContain(
      "Your browser asks for your location once"
    );

    button.focus();
    await press(button);
    // Native disabled would drop keyboard focus to the page mid-press.
    expect(button.disabled).toBe(false);
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(document.activeElement).toBe(button);
    await press(button);
    expect(watchPosition).toHaveBeenCalledTimes(1);

    await act(async () => {
      answer({ code: 1 });
      await Promise.resolve();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(button.getAttribute("aria-disabled")).toBeNull();
    await view.unmount();
  });

  test("Denied permission shows a plain message and still submits the reading", async () => {
    state.status = myStatus({
      rule: {
        configured: true,
        enforcementMode: "report_only",
        needsLocation: true,
        requirement: "geofence",
      },
    });
    watchPosition.mockImplementation((_success, error) => error({ code: 1 }));
    const view = await mount();

    await press(findButton(view.container, "Clock in"));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(postedBody()).toEqual({
      action: "clock_in",
      location: { code: "permission_denied", kind: "error" },
      pressId: expect.any(String),
    });
    const status = view.container.querySelector('[role="status"][aria-live="polite"]').textContent;
    expect(status).toBe(
      "Clock-in recorded. Recorded without your location, so this check is marked uncertain. Your browser or device blocked location. The steps below turn it on."
    );
    // The test browser's user agent names no platform, so every set of steps is shown.
    const help = view.container.querySelector(
      'section[aria-labelledby="office-check-in-location-help"]'
    );
    expect(help.textContent).toContain("How to turn location on");
    for (const label of ["On a Mac", "On Windows", "On an iPhone or iPad", "On Android"]) {
      expect(help.textContent).toContain(label);
    }
    expect(help.textContent).toContain("Privacy & Security, then Location Services");
    expect(help.querySelector("details")).toBeNull();
    await view.unmount();
  });

  test("Shows the route's refusal as an alert", async () => {
    fetchMock.mockImplementationOnce(async () =>
      Response.json(
        { code: "NO_OFFICE_ASSIGNED", error: "NO_OFFICE_ASSIGNED", ok: false },
        { status: 409 }
      )
    );
    const view = await mount();
    await press(findButton(view.container, "Clock in"));
    expect(view.container.querySelector('[role="alert"]').textContent).toBe(
      "You aren't assigned to an office yet. Ask an admin to assign you."
    );
    await view.unmount();
  });

  test("Offers Clock out with today's result once clocked in", async () => {
    state.status = myStatus({ today: checkIn("staff_me") });
    const view = await mount();
    expect(findButton(view.container, "Clock out")).toBeTruthy();
    expect(view.container.textContent).toContain("09:15");
    expect(view.container.textContent).toContain("Clock-in checkPass");
    await view.unmount();
  });

  test("Sends today's displayed open session id as targetCheckInId on Clock out", async () => {
    state.status = myStatus({
      sessions: [
        checkIn("staff_me", { _id: "officeCheckIns_open_now" }),
        checkIn("staff_me", {
          _id: "officeCheckIns_morning",
          clockOutAt: Date.UTC(2026, 10, 5, 7, 30),
          status: "closed",
        }),
      ],
    });
    const view = await mount();
    await press(findButton(view.container, "Clock out"));
    expect(postedBody()).toEqual({
      action: "clock_out",
      location: { kind: "not_requested" },
      pressId: expect.any(String),
      targetCheckInId: "officeCheckIns_open_now",
    });
    await view.unmount();
  });

  test("Sends the displayed earlier session id as targetCheckInId on Clock out now", async () => {
    state.status = myStatus({
      openFromEarlierDay: checkIn("staff_me", {
        _id: "officeCheckIns_earlier_override",
        clockInAt: Date.now() - 9 * 3_600_000,
        workDate: "2026-11-04",
      }),
    });
    const view = await mount();
    await press(findButton(view.container, "Clock out now"));
    expect(postedBody()).toEqual({
      action: "clock_out",
      location: { kind: "not_requested" },
      pressId: expect.any(String),
      targetCheckInId: "officeCheckIns_earlier_override",
    });
    await view.unmount();
  });

  test("Labels a failed check by the person's answer instead of Fail", async () => {
    const failed = verification("fail", "outside_allowlist");
    const badgeFor = async (overrides) => {
      state.status = myStatus({ today: checkIn("staff_me", { clockIn: failed, ...overrides }) });
      const view = await mount();
      const text = view.container.textContent;
      await view.unmount();
      return text;
    };
    const touring = await badgeFor({ awayReason: "on_tour" });
    expect(touring).toContain("Clock-in checkUnder review");
    expect(touring).toContain("Office internet: Not connected through the office internet.");
    expect(touring).not.toContain("Fail");
    expect(touring).not.toContain(": fail.");
    expect(await badgeFor({ awayReason: "market_visit" })).toContain("Clock-in checkUnder review");
    expect(await badgeFor({ awayReason: "out_of_office" })).toContain(
      "Clock-in checkNot in office"
    );
    // Without an answer the check still says what happened.
    const unanswered = await badgeFor({});
    expect(unanswered).toContain("Clock-in checkFail");
    expect(unanswered).toContain("Office internet: fail.");
  });

  test("Explains a check that didn't pass in plain words", async () => {
    state.status = myStatus({
      today: checkIn("staff_me", { clockIn: verification("fail", "outside_allowlist") }),
    });
    const view = await mount();
    expect(view.container.textContent).toContain("Not connected through the office internet.");
    await view.unmount();
  });

  test("Asks where you're working when the check fails, and saves the answer", async () => {
    state.status = myStatus({
      today: checkIn("staff_me", { clockIn: verification("fail", "outside_allowlist") }),
    });
    const view = await mount();
    const group = view.container.querySelector("fieldset[aria-labelledby]");
    expect(group.textContent).toContain("Where are you working today?");
    expect(group.textContent).toContain("We couldn't confirm you're at the office.");
    const labels = [...group.querySelectorAll("button")].map((button) => button.textContent);
    expect(labels).toEqual(["On tour", "Sales call", "Work from home"]);

    expect(group.textContent).toContain(
      "On tour and Sales call share your location at that moment with the people who oversee you"
    );

    givePosition();
    await press(findButton(group, "Sales call"));
    await settle();
    expect(watchPosition).toHaveBeenCalledTimes(1);
    expect(chooseAwayReason).toHaveBeenCalledWith({
      checkInId: "officeCheckIns_staff_me",
      location: {
        accuracyMeters: 18,
        capturedAt: READING_AT,
        kind: "position",
        latitude: 19.076_001,
        longitude: 72.877_656,
        readAt: expect.any(Number),
      },
      reason: "market_visit",
    });
    await view.unmount();
  });

  test("Work from home saves without asking for a location", async () => {
    state.status = myStatus({
      today: checkIn("staff_me", { clockIn: verification("fail", "outside_allowlist") }),
    });
    const view = await mount();
    const group = view.container.querySelector("fieldset[aria-labelledby]");
    await press(findButton(group, "Work from home"));
    await settle();
    expect(watchPosition).not.toHaveBeenCalled();
    expect(chooseAwayReason).toHaveBeenCalledWith({
      checkInId: "officeCheckIns_staff_me",
      reason: "out_of_office",
    });
    await view.unmount();
  });

  test("Doesn't save On tour without a location, and shows how to turn it on", async () => {
    state.status = myStatus({
      today: checkIn("staff_me", { clockIn: verification("fail", "outside_allowlist") }),
    });
    watchPosition.mockImplementation((_success, error) => error({ code: 1 }));
    const view = await mount();
    const group = view.container.querySelector("fieldset[aria-labelledby]");
    await press(findButton(group, "On tour"));
    await settle();
    expect(chooseAwayReason).not.toHaveBeenCalled();
    expect(group.querySelector('[role="alert"]').textContent).toBe(
      "Not saved: On tour and Sales call need your location. Your browser or device blocked location. The steps below turn it on."
    );
    expect(group.textContent).toContain("How to turn location on");
    expect(findButton(group, "On tour").getAttribute("aria-disabled")).toBeNull();
    await view.unmount();
  });

  test("Stops asking where you're working once you've clocked out", async () => {
    state.status = myStatus({
      today: checkIn("staff_me", {
        clockIn: verification("fail", "outside_allowlist"),
        clockOutAt: Date.UTC(2026, 10, 5, 12, 30),
        status: "closed",
      }),
    });
    const view = await mount();
    expect(view.container.querySelector("fieldset[aria-labelledby]")).toBeNull();
    expect(view.container.textContent).not.toContain("Where are you working today?");
    await view.unmount();
  });

  test("Lists you in Team today, but only to look at", async () => {
    state.status = myStatus({ canOversee: true });
    state.team = team();
    state.team.rows = [
      ...state.team.rows,
      { ...teamRow("staff_me", "Nishit Test", checkIn("staff_me")), canReview: false },
    ];
    const view = await mount();
    await press(findButton(view.container, "Open Nishit Test"));
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog.textContent).toContain("You can't change this record.");
    for (const label of ["Review", "Correct times", "Add a session", "Delete session"]) {
      expect(findButton(dialog, label)).toBeUndefined();
    }
    await view.unmount();
  });

  test("Shows the person the location they shared, with a map link", async () => {
    state.status = myStatus({
      today: checkIn("staff_me", {
        awayLocation: SHARED_POINT,
        awayReason: "on_tour",
        clockIn: verification("fail", "outside_allowlist"),
      }),
    });
    const view = await mount();
    expect(view.container.textContent).toContain(
      "Shared with the people who oversee you. Location at 12:00, accurate to about 18 m."
    );
    const link = [...view.container.querySelectorAll("a")].find(
      (anchor) => anchor.textContent === "Open in Google Maps"
    );
    expect(link.getAttribute("href")).toBe("https://www.google.com/maps?q=19.076001,72.877656");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    await view.unmount();
  });

  test("Shows the saved answer as chosen, and asks nothing when the check passed", async () => {
    state.status = myStatus({
      today: checkIn("staff_me", {
        awayReason: "on_tour",
        clockIn: verification("uncertain", "ip_unavailable"),
      }),
    });
    const chosen = await mount();
    const group = chosen.container.querySelector("fieldset[aria-labelledby]");
    expect(group.textContent).toContain("Your manager sees this with your check-in.");
    expect(findButton(group, "On tour").getAttribute("aria-pressed")).toBe("true");
    expect(findButton(group, "Work from home").getAttribute("aria-pressed")).toBe("false");
    // Pressing the chosen answer again sends nothing.
    await press(findButton(group, "On tour"));
    expect(chooseAwayReason).not.toHaveBeenCalled();
    await chosen.unmount();

    state.status = myStatus({ today: checkIn("staff_me") });
    const passed = await mount();
    expect(passed.container.textContent).not.toContain("Where are you working today?");
    await passed.unmount();
  });

  test("Says plainly when the answer couldn't be saved, and lets you try again", async () => {
    state.status = myStatus({
      today: checkIn("staff_me", { clockIn: verification("fail", "outside_allowlist") }),
    });
    chooseAwayReason.mockImplementationOnce(() =>
      Promise.reject(Object.assign(new Error("refused"), { data: "ALREADY_REVIEWED" }))
    );
    givePosition();
    const view = await mount();
    const group = view.container.querySelector("fieldset[aria-labelledby]");
    await press(findButton(group, "On tour"));
    await settle();
    expect(group.querySelector('[role="alert"]').textContent).toBe(
      "A manager has already reviewed this check-in, so the answer can't change."
    );
    const button = findButton(group, "On tour");
    expect(button.getAttribute("aria-disabled")).toBeNull();
    await press(button);
    await settle();
    expect(chooseAwayReason).toHaveBeenCalledTimes(2);
    await view.unmount();
  });
});

describe("Office check-in: when a check doesn't pass or a day runs over", () => {
  const statusText = (view) =>
    view.container.querySelector('[role="status"][aria-live="polite"]').textContent;

  test("Offers Check again with what to change, and keeps the clock-in time", async () => {
    state.status = myStatus({
      today: checkIn("staff_me", { clockIn: verification("fail", "outside_allowlist") }),
    });
    const view = await mount();
    expect(view.container.textContent).toContain(
      "If you're at the office, connect to the office internet, then check again."
    );
    await press(findButton(view.container, "Check again"));
    expect(postedBody().action).toBe("clock_in");
    expect(statusText(view)).toBe("Checked again. Your clock-in time hasn't changed.");
    await view.unmount();
  });

  test("Shows the busy text on the button that was pressed only", async () => {
    state.status = myStatus({
      today: checkIn("staff_me", { clockIn: verification("fail", "outside_allowlist") }),
    });
    const { promise, resolve } = Promise.withResolvers();
    fetchMock.mockImplementationOnce(() => promise);
    const view = await mount();
    await press(findButton(view.container, "Check again"));
    expect(findButton(view.container, "Recording…").getAttribute("aria-busy")).toBe("true");
    const clockOut = findButton(view.container, "Clock out");
    expect(clockOut.getAttribute("aria-busy")).toBeNull();
    expect(clockOut.getAttribute("aria-disabled")).toBe("true");
    await act(async () => resolve(Response.json({ ok: true, replayed: false })));
    await settle();
    expect(findButton(view.container, "Check again")).toBeTruthy();
    await view.unmount();
  });

  const FAILED = verification("fail", "outside_allowlist");
  const REVIEWED = {
    decision: "accepted",
    reason: "Seen at desk",
    reviewedAt: 2,
    reviewerName: "Asha Rao",
    reviewerStaffId: "staff_asha",
  };

  test.each([
    ["the check passed", {}],
    ["a manager reviewed it", { clockIn: FAILED, review: REVIEWED }],
  ])("Offers no Check again once %s", async (_when, overrides) => {
    state.status = myStatus({ today: checkIn("staff_me", overrides) });
    const view = await mount();
    expect(findButton(view.container, "Check again")).toBeUndefined();
    await view.unmount();
  });

  test("Explains a replayed session by asking for a reload, not a device clock change", async () => {
    fetchMock.mockImplementationOnce(async () => Response.json({ ok: true, replayed: true }));
    const view = await mount();
    await press(findButton(view.container, "Clock in"));
    expect(statusText(view)).toContain("You're already clocked in.");
    expect(statusText(view)).toContain("Reload the page");
    expect(statusText(view)).not.toContain("date and time");
    await view.unmount();
  });

  const hoursAgo = (hours) =>
    checkIn("staff_me", { clockInAt: Date.now() - hours * 3_600_000, workDate: "2026-11-04" });

  test("Lets someone clock out after midnight, and leaves a forgotten day to a manager", async () => {
    state.status = myStatus({ openFromEarlierDay: hoursAgo(9) });
    const late = await mount();
    expect(late.container.textContent).toContain("You're still clocked in from 04/11/2026");
    expect(findButton(late.container, "Clock in")).toBeTruthy();
    await press(findButton(late.container, "Clock out now"));
    expect(postedBody()).toEqual({
      action: "clock_out",
      location: { kind: "not_requested" },
      pressId: expect.any(String),
      targetCheckInId: "officeCheckIns_staff_me",
    });
    expect(statusText(late)).toBe("Clock-out recorded.");
    await late.unmount();

    state.status = myStatus({ openFromEarlierDay: hoursAgo(30) });
    const forgotten = await mount();
    expect(findButton(forgotten.container, "Clock out now")).toBeUndefined();
    expect(forgotten.container.textContent).toContain("A manager can add the time.");
    await forgotten.unmount();
  });

  const LATE_MS = 16 * 60 * 60 * 1000;
  const SERVER_NOW = Date.UTC(2026, 2, 30, 5, 0, 0);

  test("Gates Clock out now on the server clock, not device skew, at exactly 16h and +1ms", async () => {
    for (const skew of [-6 * 3_600_000, -300_000, -1, 0, 1, 300_000, 6 * 3_600_000]) {
      // Include a page whose rounded device tick sits in another part of the hour.
      for (const [elapsed, visible] of [
        [LATE_MS - 1, true],
        [LATE_MS, true],
        [LATE_MS + 1, false],
        [LATE_MS + 300_000, false],
      ]) {
        jest.useFakeTimers();
        try {
          jest.setSystemTime(SERVER_NOW + skew);
          state.status = myStatus({
            openFromEarlierDay: checkIn("staff_me", {
              clockInAt: SERVER_NOW - elapsed,
              workDate: "2026-03-29",
            }),
            serverNow: SERVER_NOW,
          });
          // biome-ignore lint/performance/noAwaitInLoops: each skew and elapsed boundary mounts and unmounts the same view in order.
          const view = await mount();
          const button = findButton(view.container, "Clock out now");
          if (visible) {
            expect(button, `skew ${skew}, elapsed ${elapsed}`).toBeTruthy();
            expect(view.container.textContent).toContain("You're still clocked in from");
          } else {
            expect(button, `skew ${skew}, elapsed ${elapsed}`).toBeUndefined();
            expect(view.container.textContent).toContain("A manager can add the time.");
          }
          await view.unmount();
        } finally {
          jest.useRealTimers();
        }
      }
    }
  });

  test("Hides Clock out now at 16h + 1ms while the page stays mounted", async () => {
    jest.useFakeTimers();
    try {
      const clockInAt = SERVER_NOW - LATE_MS;
      state.status = myStatus({
        openFromEarlierDay: checkIn("staff_me", { clockInAt, workDate: "2026-03-29" }),
        serverNow: SERVER_NOW - 1000,
      });
      const view = await mount();
      expect(findButton(view.container, "Clock out now")).toBeTruthy();

      await act(() => {
        jest.advanceTimersByTime(1000);
      });
      // Exactly 16 hours is still inclusive.
      expect(findButton(view.container, "Clock out now")).toBeTruthy();

      await act(() => {
        jest.advanceTimersByTime(1);
      });
      expect(findButton(view.container, "Clock out now")).toBeUndefined();
      expect(view.container.textContent).toContain("A manager can add the time.");
      await view.unmount();
    } finally {
      jest.useRealTimers();
    }
  });

  test.each([
    ["-6h", -6 * 3_600_000],
    ["+6h", 6 * 3_600_000],
  ])(
    "Anchors a delayed fresh status at delivery and expires it one second later (skew %s)",
    async (_label, skew) => {
      jest.useFakeTimers();
      try {
        const clockInAt = SERVER_NOW - LATE_MS;
        const deliveredServerNow = SERVER_NOW - 1000;
        jest.setSystemTime(SERVER_NOW - 4000 + skew);
        state.status = undefined;
        const view = await mount();
        try {
          expect(view.container.textContent).toContain("Loading your check-in");
          await act(() => jest.advanceTimersByTime(4000));
          state.status = myStatus({
            openFromEarlierDay: checkIn("staff_me", { clockInAt, workDate: "2026-03-29" }),
            serverNow: deliveredServerNow,
          });
          await view.rerender();
          expect(findButton(view.container, "Clock out now")).toBeTruthy();
          await act(() => jest.advanceTimersByTime(1000));
          expect(findButton(view.container, "Clock out now")).toBeTruthy();
          await act(() => jest.advanceTimersByTime(1));
          expect(findButton(view.container, "Clock out now")).toBeUndefined();
          expect(view.container.textContent).toContain("A manager can add the time.");
        } finally {
          await view.unmount();
        }
      } finally {
        jest.useRealTimers();
      }
    }
  );

  test("A fetch pause before the first status starts a fresh anchor when it resumes", async () => {
    jest.useFakeTimers();
    try {
      const clockInAt = SERVER_NOW - LATE_MS;
      const deliveredServerNow = SERVER_NOW - 1000;
      jest.setSystemTime(SERVER_NOW - 4000);
      state.status = undefined;
      const view = await mount();
      try {
        expect(view.container.textContent).toContain("Loading your check-in");
        await view.rerender({ canFetch: false });
        expect(view.container.textContent).toBe("");
        await act(() => jest.advanceTimersByTime(89_000));
        await view.rerender({ canFetch: true });
        state.status = myStatus({
          openFromEarlierDay: checkIn("staff_me", { clockInAt, workDate: "2026-03-29" }),
          serverNow: deliveredServerNow,
        });
        await view.rerender();
        expect(findButton(view.container, "Clock out now")).toBeTruthy();
        await act(() => jest.advanceTimersByTime(1000));
        expect(findButton(view.container, "Clock out now")).toBeTruthy();
        await act(() => jest.advanceTimersByTime(1));
        expect(findButton(view.container, "Clock out now")).toBeUndefined();
        expect(view.container.textContent).toContain("A manager can add the time.");
      } finally {
        await view.unmount();
      }
    } finally {
      jest.useRealTimers();
    }
  });

  test("A fetch pause after a delivered status discards its elapsed time when it resumes", async () => {
    jest.useFakeTimers();
    try {
      const clockInAt = SERVER_NOW - LATE_MS;
      const sampledAt = SERVER_NOW - 1000;
      jest.setSystemTime(sampledAt);
      state.status = myStatus({
        openFromEarlierDay: checkIn("staff_me", { clockInAt, workDate: "2026-03-29" }),
        serverNow: sampledAt,
      });
      const view = await mount();
      try {
        expect(findButton(view.container, "Clock out now")).toBeTruthy();
        await act(() => jest.advanceTimersByTime(400));
        await view.rerender({ canFetch: false });
        expect(view.container.textContent).toBe("");
        await act(() => jest.advanceTimersByTime(89_000));
        await view.rerender({ canFetch: true });
        state.status = myStatus({
          openFromEarlierDay: checkIn("staff_me", { clockInAt, workDate: "2026-03-29" }),
          serverNow: SERVER_NOW - 1000,
        });
        await view.rerender();
        expect(findButton(view.container, "Clock out now")).toBeTruthy();
        await act(() => jest.advanceTimersByTime(1000));
        expect(findButton(view.container, "Clock out now")).toBeTruthy();
        await act(() => jest.advanceTimersByTime(1));
        expect(findButton(view.container, "Clock out now")).toBeUndefined();
        expect(view.container.textContent).toContain("A manager can add the time.");
      } finally {
        await view.unmount();
      }
    } finally {
      jest.useRealTimers();
    }
  });

  test("A backward device wall-clock jump cannot extend an existing cutoff", async () => {
    jest.useFakeTimers();
    try {
      const clockInAt = SERVER_NOW - LATE_MS;
      const sampledAt = SERVER_NOW - 60_000;
      jest.setSystemTime(sampledAt);
      state.status = myStatus({
        openFromEarlierDay: checkIn("staff_me", { clockInAt, workDate: "2026-03-29" }),
        serverNow: sampledAt,
      });
      const view = await mount();
      try {
        expect(findButton(view.container, "Clock out now")).toBeTruthy();
        await act(() => jest.advanceTimersByTime(30_000));
        jest.setSystemTime(Date.now() - 2 * 3_600_000);
        await act(() => jest.advanceTimersByTime(30_000));
        // Exactly 16 hours is still inclusive under monotonic elapsed time.
        expect(findButton(view.container, "Clock out now")).toBeTruthy();
        await act(() => jest.advanceTimersByTime(1));
        expect(findButton(view.container, "Clock out now")).toBeUndefined();
        expect(view.container.textContent).toContain("A manager can add the time.");
      } finally {
        await view.unmount();
      }
    } finally {
      jest.useRealTimers();
    }
  });

  test("Today / Office setup switch on one subscription never reopens an expired Clock out now", async () => {
    jest.useFakeTimers();
    try {
      const clockInAt = SERVER_NOW - LATE_MS;
      const sampledAt = SERVER_NOW - 1000;
      jest.setSystemTime(sampledAt);
      state.status = myStatus({
        canOversee: true,
        openFromEarlierDay: checkIn("staff_me", { clockInAt, workDate: "2026-03-29" }),
        serverNow: sampledAt,
      });
      state.team = team();
      const view = await mount({ admin: true });
      try {
        expect(findButton(view.container, "Clock out now")).toBeTruthy();
        await act(() => jest.advanceTimersByTime(1001));
        expect(findButton(view.container, "Clock out now")).toBeUndefined();
        await press(findButton(view.container, "Office setup"));
        expect(findButton(view.container, "Clock out now")).toBeUndefined();
        await press(findButton(view.container, "Today"));
        expect(findButton(view.container, "Clock out now")).toBeUndefined();
        expect(view.container.textContent).toContain("A manager can add the time.");
      } finally {
        await view.unmount();
      }
    } finally {
      jest.useRealTimers();
    }
  });

  test("Keeps counting down while Office setup is open and stays expired on return", async () => {
    jest.useFakeTimers();
    try {
      const clockInAt = SERVER_NOW - LATE_MS;
      const sampledAt = SERVER_NOW - 1000;
      jest.setSystemTime(sampledAt);
      state.status = myStatus({
        canOversee: true,
        openFromEarlierDay: checkIn("staff_me", { clockInAt, workDate: "2026-03-29" }),
        serverNow: sampledAt,
      });
      state.team = team();
      const view = await mount({ admin: true });
      try {
        expect(findButton(view.container, "Clock out now")).toBeTruthy();
        await act(() => jest.advanceTimersByTime(600));
        expect(findButton(view.container, "Clock out now")).toBeTruthy();
        await press(findButton(view.container, "Office setup"));
        expect(view.container.textContent).not.toContain("My day");
        await act(() => jest.advanceTimersByTime(401));
        await press(findButton(view.container, "Today"));
        expect(findButton(view.container, "Clock out now")).toBeUndefined();
        expect(view.container.textContent).toContain("A manager can add the time.");
      } finally {
        await view.unmount();
      }
    } finally {
      jest.useRealTimers();
    }
  });

  test("Expires a fresh earlier-day button after 15 hours at 16h inclusive and 16h + 1ms", async () => {
    jest.useFakeTimers();
    try {
      const clockInAt = SERVER_NOW - LATE_MS;
      const sampledAt = SERVER_NOW - 15 * 3_600_000;
      jest.setSystemTime(sampledAt);
      state.status = myStatus({
        openFromEarlierDay: checkIn("staff_me", { clockInAt, workDate: "2026-03-29" }),
        serverNow: sampledAt,
      });
      const view = await mount();
      try {
        expect(findButton(view.container, "Clock out now")).toBeTruthy();
        await act(() => jest.advanceTimersByTime(15 * 3_600_000));
        expect(findButton(view.container, "Clock out now")).toBeTruthy();
        await act(() => jest.advanceTimersByTime(1));
        expect(findButton(view.container, "Clock out now")).toBeUndefined();
      } finally {
        await view.unmount();
      }
    } finally {
      jest.useRealTimers();
    }
  });

  test("Anchors myStatus referenceNow to mount time and keeps five-minute stability while mounted", async () => {
    jest.useFakeTimers();
    try {
      const QUANTUM = 5 * 60 * 1000;
      const mountAt = Date.UTC(2026, 2, 30, 10, 2, 30);
      jest.setSystemTime(mountAt);
      const view = await mount();
      try {
        expect(state.statusReferenceNow).toBe(mountAt);
        await act(() => jest.advanceTimersByTime(QUANTUM - 1));
        expect(state.statusReferenceNow).toBe(mountAt);
        await act(() => jest.advanceTimersByTime(1));
        expect(state.statusReferenceNow).toBe(mountAt + QUANTUM);
      } finally {
        await view.unmount();
      }
    } finally {
      jest.useRealTimers();
    }
  });

  test("A backward device wall-clock jump cannot stall myStatus referenceNow", async () => {
    jest.useFakeTimers();
    try {
      const QUANTUM = 5 * 60 * 1000;
      const mountAt = Date.UTC(2026, 2, 30, 10, 2, 30);
      jest.setSystemTime(mountAt);
      const view = await mount();
      try {
        expect(state.statusReferenceNow).toBe(mountAt);
        await act(() => jest.advanceTimersByTime(4 * 60 * 1000));
        expect(state.statusReferenceNow).toBe(mountAt);
        jest.setSystemTime(Date.now() - 2 * 3_600_000);
        await act(() => jest.advanceTimersByTime(60 * 1000));
        expect(state.statusReferenceNow).toBe(mountAt + QUANTUM);
      } finally {
        await view.unmount();
      }
    } finally {
      jest.useRealTimers();
    }
  });

  test("A repeated status with the same serverNow keeps elapsed time instead of rewinding", async () => {
    jest.useFakeTimers();
    try {
      const clockInAt = SERVER_NOW - LATE_MS;
      const start = SERVER_NOW - 5000;
      jest.setSystemTime(start);
      const status = () =>
        myStatus({
          openFromEarlierDay: checkIn("staff_me", { clockInAt, workDate: "2026-03-29" }),
          serverNow: start,
        });
      state.status = status();
      const view = await mount();
      try {
        expect(findButton(view.container, "Clock out now")).toBeTruthy();
        await act(() => jest.advanceTimersByTime(4000));
        state.status = status();
        await view.rerender();
        expect(findButton(view.container, "Clock out now")).toBeTruthy();
        await act(() => jest.advanceTimersByTime(1001));
        expect(findButton(view.container, "Clock out now")).toBeUndefined();
      } finally {
        await view.unmount();
      }
    } finally {
      jest.useRealTimers();
    }
  });

  test("A fresh status push later anchors at delivery without adding mount elapsed", async () => {
    jest.useFakeTimers();
    try {
      const clockInAt = SERVER_NOW - LATE_MS;
      const start = SERVER_NOW - 5000;
      jest.setSystemTime(start);
      state.status = myStatus({
        openFromEarlierDay: checkIn("staff_me", { clockInAt, workDate: "2026-03-29" }),
        serverNow: start,
      });
      const view = await mount();
      try {
        expect(findButton(view.container, "Clock out now")).toBeTruthy();
        await act(() => jest.advanceTimersByTime(4001));
        state.status = myStatus({
          openFromEarlierDay: checkIn("staff_me", { clockInAt, workDate: "2026-03-29" }),
          serverNow: SERVER_NOW - 999,
        });
        await view.rerender();
        expect(findButton(view.container, "Clock out now")).toBeTruthy();
        await act(() => jest.advanceTimersByTime(1000));
        expect(findButton(view.container, "Clock out now")).toBeUndefined();
      } finally {
        await view.unmount();
      }
    } finally {
      jest.useRealTimers();
    }
  });

  test("After a clock-out with no answer, NOT_CLOCKED_IN says it may be recorded", async () => {
    state.status = myStatus({ openFromEarlierDay: hoursAgo(9) });
    fetchMock
      .mockImplementationOnce(() => Promise.reject(new TypeError("offline")))
      .mockImplementationOnce(() => Promise.reject(new TypeError("offline")));
    const view = await mount();
    jest.useFakeTimers();
    try {
      await press(findButton(view.container, "Clock out now"));
      await settle();
      await settle();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      await act(() => {
        jest.advanceTimersByTime(1000);
      });
      await settle();
      await settle();
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(view.container.querySelector('[role="alert"]').textContent).toContain(
        "may not be recorded"
      );

      fetchMock.mockImplementationOnce(async () =>
        Response.json({ code: "NOT_CLOCKED_IN", error: "x", ok: false }, { status: 409 })
      );
      await press(findButton(view.container, "Clock out now"));
      await settle();
      await settle();
      expect(view.container.querySelector('[role="alert"]').textContent).toBe(
        "Your clock-out may already be recorded. Reload the page to check your times before pressing again."
      );
      await view.unmount();
    } finally {
      jest.useRealTimers();
    }
  });
});

describe("Office check-in: Today and Office setup", () => {
  test("Shows no section switch to people who can't set up offices", async () => {
    state.status = myStatus({ canOversee: true });
    state.team = team();
    const view = await mount();
    expect(findButton(view.container, "Office setup")).toBeUndefined();
    expect(view.container.textContent).toContain("My day");
    expect(state.overviewReads).toBe(0);
    await view.unmount();
  });

  test("Lets an admin switch to Office setup, which reads the overview only then", async () => {
    const view = await mount({ admin: true });
    const setup = findButton(view.container, "Office setup");
    expect(findButton(view.container, "Today").getAttribute("aria-pressed")).toBe("true");
    expect(setup.getAttribute("aria-pressed")).toBe("false");
    expect(state.overviewReads).toBe(0);

    await press(setup);
    expect(setup.getAttribute("aria-pressed")).toBe("true");
    expect(view.container.textContent).toContain("Offices");
    expect(view.container.textContent).not.toContain("My day");
    expect(state.overviewReads).toBeGreaterThan(0);

    await press(findButton(view.container, "Today"));
    expect(view.container.textContent).toContain("My day");
    await view.unmount();
  });
});

describe("Office check-in: team today", () => {
  test("Hides the team list from people who oversee no one", async () => {
    const view = await mount();
    expect(view.container.textContent).not.toContain("Team today");
    await view.unmount();
  });

  test("Gives each person one status in words, times in and out, and one action", async () => {
    state.status = myStatus({ canOversee: true });
    state.team = team();
    const view = await mount();
    const table = view.container.querySelector("table");
    const rowFor = (name) =>
      [...table.querySelectorAll("tbody tr")].find((row) => row.textContent.includes(name));

    expect(view.container.textContent).toContain("Team today");
    expect(rowFor("Asha Rao").textContent).toContain("In · Pass");
    expect(rowFor("Vikram Shah").textContent).toContain("Awaiting review");
    expect(rowFor("Meera Iyer").textContent).toContain("Out · Pass");
    expect(rowFor("Meera Iyer").textContent).toContain("09:15 → 18:00");
    expect(rowFor("Dev Patel").textContent).toContain("Not in");
    expect(rowFor("Rhea Kapoor").textContent).toContain("On tour");
    for (const name of ["Asha Rao", "Vikram Shah", "Meera Iyer", "Dev Patel", "Rhea Kapoor"]) {
      const buttons = rowFor(name).querySelectorAll("button");
      expect(buttons).toHaveLength(1);
      expect(buttons[0].getAttribute("aria-label")).toBe(`Open ${name}`);
      expect(buttons[0].textContent).toBe("Open");
    }
    expect(view.container.textContent).toContain("2 in · 1 out · 1 awaiting review · 1 not in");
    // One office: no office filter, and no department or office sublines.
    expect(view.container.querySelector("#office-check-in-team-office")).toBeNull();
    expect(table.textContent).not.toContain("Sales");
    await view.unmount();
  });

  test("Keeps the column names over a team that scrolls, as every list does", async () => {
    state.status = myStatus({ canOversee: true });
    state.team = team();
    const view = await mount();
    const box = view.container.querySelector('[aria-label="Scrollable records table"]');
    const pinned = () => view.container.querySelector('[data-slot="pinned-column-names"]');
    expect(box.querySelector("thead").classList.contains("sticky")).toBe(true);
    expect(pinned()).toBeNull();
    Object.defineProperty(box, "clientWidth", { configurable: true, value: 400 });
    Object.defineProperty(box, "scrollWidth", { configurable: true, value: 700 });
    await act(() => {
      box.dispatchEvent(new dom.window.Event("scroll"));
    });
    expect([...pinned().querySelectorAll("th")].map((name) => name.textContent)).toEqual([
      "Name",
      "Status",
      "In → out",
      "Action",
    ]);
    await view.unmount();
  });

  test("Lets a reviewer open the location someone shared in Google Maps", async () => {
    state.status = myStatus({ canOversee: true });
    state.team = team();
    state.team.rows = state.team.rows.map((row) =>
      row.name === "Rhea Kapoor"
        ? teamRow(row.staffId, row.name, { ...row.checkIn, awayLocation: SHARED_POINT })
        : row
    );
    const view = await mount();
    await press(findButton(view.container, "Open Rhea Kapoor"));
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog.textContent).toContain("They said they're working: On tour.");
    expect(dialog.textContent).toContain("Location at 12:00, accurate to about 18 m.");
    const link = [...dialog.querySelectorAll("a")].find(
      (anchor) => anchor.textContent === "Open in Google Maps"
    );
    expect(link.getAttribute("href")).toBe("https://www.google.com/maps?q=19.076001,72.877656");
    await view.unmount();
  });

  test("Tells a reviewer when an older answer has no saved location", async () => {
    state.status = myStatus({ canOversee: true });
    state.team = team();
    const view = await mount();
    await press(findButton(view.container, "Open Rhea Kapoor"));
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog.textContent).toContain("No location was saved with this answer.");
    expect(dialog.textContent).not.toContain("Open in Google Maps");
    await view.unmount();
  });

  test("Opens a pending check-in straight into a review that needs a reason", async () => {
    state.status = myStatus({ canOversee: true });
    state.team = team();
    const view = await mount();

    await press(findButton(view.container, "Open Vikram Shah"));
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog.textContent).toContain("Vikram Shah");
    expect(dialog.textContent).toContain("Not connected through the office internet.");

    await act(() => {
      dialog.querySelector('input[value="accepted"]').click();
    });
    await press(findButton(dialog, "Save review"));

    const reason = dialog.querySelector("textarea");
    expect(review).not.toHaveBeenCalled();
    expect(reason.getAttribute("aria-invalid")).toBe("true");
    expect(dialog.textContent).toContain("Enter a reason of at least 3 characters.");

    await act(async () => typeInto(dom, reason, "Confirmed with the branch manager"));
    await press(findButton(dialog, "Save review"));

    expect(review).toHaveBeenCalledWith({
      answersClash: true,
      checkInId: "officeCheckIns_staff_vikram",
      decision: "accepted",
      reason: "Confirmed with the branch manager",
      seen: { decision: "", reason: "" },
    });
    expect(toastSuccess).toHaveBeenCalledWith("Review saved for Vikram Shah.");
    await view.unmount();
  });

  test("Offers Review and Correct times from one record dialog", async () => {
    state.status = myStatus({ canOversee: true });
    state.team = team();
    const view = await mount();

    await press(findButton(view.container, "Open Asha Rao"));
    const dialog = document.querySelector('[role="dialog"]');
    expect(findButton(dialog, "Review")).toBeTruthy();
    expect(findButton(dialog, "Correct times")).toBeTruthy();

    await press(findButton(dialog, "Correct times"));
    const [clockIn] = dialog.querySelectorAll('input[type="time"]');
    expect(clockIn.value).toBe("09:15");
    await act(async () => typeInto(dom, clockIn, "09:05"));
    await act(async () => typeInto(dom, dialog.querySelector("textarea"), "Badge time was late"));
    await press(findButton(dialog, "Save times"));
    expect(correctTimes).toHaveBeenCalledWith({
      answersClash: true,
      checkInId: "officeCheckIns_staff_asha",
      clockInAt: Date.UTC(2026, 10, 5, 3, 35),
      clockOutAt: null,
      reason: "Badge time was late",
      // Only the time that was typed is compared.
      seen: { clockInAt: 1_793_850_300_000 },
    });
    await view.unmount();
  });

  test.each(["Review", "Correct times", "Delete session"])(
    "%s asks before its Back button or the browser's Back drops typed words",
    async (mode) => {
      state.status = myStatus({ canOversee: true, deletion: "trail" });
      state.team = team();
      const address = dom.window.location.href;
      dom.window.history.pushState(null, "", "/portal/dashboard");
      dom.window.history.pushState(null, "", address);
      const view = await mount();
      await press(findButton(view.container, "Open Asha Rao"));
      await press(findButton(dialogEl(), mode));
      await act(async () => typeInto(dom, dialogEl().querySelector("textarea"), "Typed words"));
      const question = () => document.querySelector('[role="alertdialog"]');
      const ways = [() => findButton(dialogEl(), "Back").click(), () => dom.window.history.back()];
      for (const leave of ways) {
        // biome-ignore lint/performance/noAwaitInLoops: one page, one way at a time.
        await act(async () => leave());
        await until(question);
        expect(question()?.textContent).toContain("Discard changes?");
        await press(findButton(question(), "Keep editing"));
        await until(() => !question());
        expect(dialogEl().querySelector("textarea").value).toBe("Typed words");
        expect(dom.window.location.href).toBe(address);
      }
      await press(findButton(dialogEl(), "Back"));
      await until(question);
      await press(findButton(question(), "Discard changes"));
      await until(() => findButton(dialogEl(), "Correct times"));
      expect(dialogEl().querySelector("textarea")).toBeNull();
      await view.unmount();
    }
  );

  test("Adds an entry for someone with no check-in, with a reason", async () => {
    state.status = myStatus({ canOversee: true });
    state.team = team();
    const view = await mount();

    await press(findButton(view.container, "Open Dev Patel"));
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog.textContent).toContain("Add an entry for Dev Patel");
    const [clockIn] = dialog.querySelectorAll('input[type="time"]');
    expect(document.activeElement).toBe(clockIn);
    await act(async () => typeInto(dom, clockIn, "09:30"));
    await press(findButton(dialog, "Add entry"));
    expect(recordManualEntry).not.toHaveBeenCalled();

    await act(async () => typeInto(dom, dialog.querySelector("textarea"), "Badge reader was down"));
    await press(findButton(dialog, "Add entry"));
    expect(recordManualEntry).toHaveBeenCalledWith({
      clockInAt: Date.UTC(2026, 10, 5, 4, 0),
      clockOutAt: null,
      reason: "Badge reader was down",
      staffId: "staff_dev",
      workDate: "2026-11-05",
    });
    await view.unmount();
  });
});

// 09:15 → 13:00 and 14:05 → 18:00 IST.
const MORNING = {
  _id: "officeCheckIns_morning",
  clockInAt: Date.UTC(2026, 10, 5, 3, 45),
  clockOutAt: Date.UTC(2026, 10, 5, 7, 30),
  status: "closed",
};
const AFTERNOON = { _id: "officeCheckIns_afternoon", clockInAt: Date.UTC(2026, 10, 5, 8, 35) };

function daySessions(staffId, { afternoonOpen = false } = {}) {
  const afternoon = afternoonOpen
    ? checkIn(staffId, AFTERNOON)
    : checkIn(staffId, {
        ...AFTERNOON,
        clockOutAt: Date.UTC(2026, 10, 5, 12, 30),
        status: "closed",
      });
  return [afternoon, checkIn(staffId, MORNING)];
}

function dialogEl() {
  return document.querySelector('[role="dialog"]');
}

describe("Office check-in: several sessions a day", () => {
  test("Offers Clock in again after clocking out and lists today's sessions", async () => {
    state.status = myStatus({ sessions: daySessions("staff_me") });
    const view = await mount();

    expect(findButton(view.container, "Clock out")).toBeUndefined();
    expect(findButton(view.container, "Clock in")).toBeUndefined();
    expect(view.container.textContent).toContain("Today: 09:15 → 13:00 · 14:05 → 18:00");
    // Plain staff get no delete action on their own sessions.
    expect(findButton(view.container, "Delete")).toBeUndefined();

    await press(findButton(view.container, "Clock in again"));
    expect(postedBody()).toEqual({
      action: "clock_in",
      location: { kind: "not_requested" },
      pressId: expect.any(String),
    });
    expect(view.container.querySelector('[role="status"][aria-live="polite"]').textContent).toBe(
      "Clock-in recorded."
    );
    await view.unmount();
  });

  test("Shows a still-open second session as open, with Clock out", async () => {
    state.status = myStatus({ sessions: daySessions("staff_me", { afternoonOpen: true }) });
    const view = await mount();
    expect(findButton(view.container, "Clock out")).toBeTruthy();
    expect(view.container.textContent).toContain("09:15 → 13:00 · 14:05 → open");
    await view.unmount();
  });

  test("Lets an Admin delete their own session behind a confirmation", async () => {
    state.status = myStatus({ deletion: "erase", sessions: daySessions("staff_me") });
    const view = await mount();
    expect(view.container.textContent).toContain("Today's sessions");

    await press(findButton(view.container, "Delete session 09:15 → 13:00"));
    const dialog = dialogEl();
    expect(dialog.textContent).toContain("Delete session?");
    expect(dialog.textContent).toContain("This removes the session and its history completely.");
    expect(deleteCheckIn).not.toHaveBeenCalled();

    // Both words have a place in the button, so it keeps its width while it deletes.
    const remove = findButton(dialog, "Delete session");
    expect(remove.querySelector("[data-label]").dataset.label).toBe("Deleting…");
    // The reason is optional for Admin.
    await press(remove);
    expect(deleteCheckIn).toHaveBeenCalledWith({
      checkInId: "officeCheckIns_morning",
      seenVersion: "1",
    });
    expect(toastSuccess).toHaveBeenCalledWith("Session deleted.");
    await view.unmount();
  });

  test("Never offers a Director a delete on their own sessions", async () => {
    state.status = myStatus({ deletion: "trail", sessions: daySessions("staff_me") });
    const view = await mount();
    expect(view.container.querySelector('button[aria-label^="Delete session"]')).toBeNull();
    await view.unmount();
  });

  test("Shows first in to last out with a sessions hint, and each session in the dialog", async () => {
    state.status = myStatus({ canOversee: true });
    state.team = {
      ...team(),
      rows: [
        teamRow("staff_asha", "Asha Rao", ...splitSessions(daySessions("staff_asha"))),
        teamRow("staff_dev", "Dev Patel", null),
      ],
    };
    const view = await mount();
    const asha = [...view.container.querySelectorAll("tbody tr")].find((row) =>
      row.textContent.includes("Asha Rao")
    );
    expect(asha.textContent).toContain("09:15 → 18:00");
    expect(asha.textContent).toContain("2 sessions");
    expect(asha.querySelectorAll("button")).toHaveLength(1);

    await press(findButton(view.container, "Open Asha Rao"));
    const dialog = dialogEl();
    const sessions = [...dialog.querySelectorAll("section[aria-label]")].map((section) =>
      section.getAttribute("aria-label")
    );
    expect(sessions).toEqual(["Session 14:05 → 18:00", "Session 09:15 → 13:00"]);
    expect(dialog.querySelectorAll('section button[type="button"]')).toHaveLength(4);
    // Nobody but Admin and Directors sees a delete.
    expect(findButton(dialog, "Delete session")).toBeUndefined();
    expect(findButton(dialog, "Add a session")).toBeTruthy();
    await view.unmount();
  });

  test("Lets a Director delete one session with a required reason", async () => {
    deleteCheckIn.mockImplementationOnce(async () => ({ mode: "trail" }));
    state.status = myStatus({ canOversee: true, deletion: "trail" });
    state.team = {
      ...team(),
      rows: [teamRow("staff_asha", "Asha Rao", ...splitSessions(daySessions("staff_asha")))],
    };
    const view = await mount();
    await press(findButton(view.container, "Open Asha Rao"));
    const morning = dialogEl().querySelector('section[aria-label="Session 09:15 → 13:00"]');
    await press(findButton(morning, "Delete session"));

    const dialog = dialogEl();
    expect(dialog.textContent).toContain(
      "This removes the session. A record of the deletion and your reason is kept."
    );
    await press(findButton(dialog, "Delete session"));
    const reason = dialog.querySelector("textarea");
    expect(deleteCheckIn).not.toHaveBeenCalled();
    expect(reason.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(reason);

    await act(async () => typeInto(dom, reason, "Duplicate from a test"));
    await press(findButton(dialog, "Delete session"));
    expect(deleteCheckIn).toHaveBeenCalledWith({
      checkInId: "officeCheckIns_morning",
      reason: "Duplicate from a test",
      seenVersion: "1",
    });
    expect(toastSuccess).toHaveBeenCalledWith("Session deleted for Asha Rao.");
    await view.unmount();
  });

  test("Keeps the delete dialog open and usable when the delete fails", async () => {
    deleteCheckIn.mockImplementationOnce(() => Promise.reject(new Error("Network down")));
    toastSuccess.mockClear();
    state.status = myStatus({ deletion: "erase", sessions: daySessions("staff_me") });
    const view = await mount();
    await press(findButton(view.container, "Delete session 09:15 → 13:00"));
    const dialog = dialogEl();
    await press(findButton(dialog, "Delete session"));
    expect(deleteCheckIn).toHaveBeenCalledWith({
      checkInId: "officeCheckIns_morning",
      seenVersion: "1",
    });
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(dialogEl()).toBe(dialog);
    expect(dialog.textContent).toContain("Network down");
    expect(findButton(dialog, "Delete session").disabled).toBe(false);
    await view.unmount();
  });
});

/** [newest, ...earlier] as teamRow's record and earlier arguments. */
function splitSessions([newest, ...earlier]) {
  return [newest, earlier];
}
