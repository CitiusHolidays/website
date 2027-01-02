import { afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { JSDOM } from "jsdom";
import { act } from "react";
import { until } from "../portalTestWaits";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citius.test/portal/operations/trip/1",
});
const nothing = () => undefined;
const MANY = 12;
const finished = [];
const KEY = "citius:operations:many";

/** The people as the server has them. A change really changes them, unless the test stops it. */
const server = { calls: [], groups: null, people: [], stopsAfter: Number.POSITIVE_INFINITY };
const personOf = (index) => ({
  callingStatus: "Pending",
  cancellation: false,
  changedBy: {},
  contactNo: "",
  foodPreference: index % 2 ? "Veg" : "Non-Veg",
  fullName: `Guest ${String(index).padStart(2, "0")}`,
  guestType: "Client",
  hotelAllocation: "",
  id: `t-${index}`,
  jobCardId: "jobCards_1",
  notRecordedFields: index === 1 ? ["foodPreference", "roomType"] : [],
  passportCheckStatus: "none",
  paymentType: "Company Paid",
  room: "",
  roomType: "Twin",
  ticketStatus: "",
  travelBatchCode: "",
  travelBatchId: "",
  travelBatchReference: "",
  travelHub: "",
  visaRequired: true,
  visaStatus: index === 2 ? "Checklist Shared" : "Not Started",
});
const TRIP = {
  canSetDates: false,
  clientName: "Client",
  isPostponed: false,
  jobCardId: "jobCards_1",
  jobCode: "JC-1",
  passportsRunningOut: [],
  startDate: "2027-02-01",
  steps: [],
  travelBatchId: null,
};
const change = (ids, patch) => {
  server.people = server.people.map((person) =>
    ids.includes(person.id) ? { ...person, ...patch(person) } : person
  );
};
/** What the server does with every press: it marks whom it changes, and keeps what they had. */
const had = new Map();
const mark = (byPress, field, ids, patch) => {
  const marked = server.people.filter(({ id }) => ids.includes(id));
  for (const person of marked) {
    had.set(`${byPress} ${person.id}`, person);
  }
  change(ids, (person) => ({
    ...patch(person),
    changedBy: { ...person.changedBy, [field]: byPress },
  }));
  return ids;
};
/** Only who still has the mark of this press is as before it again. */
const takeBack = (byPress, field, ids) => {
  const still = ids.filter((id) =>
    server.people.some((person) => person.id === id && person.changedBy[field] === byPress)
  );
  for (const id of still) {
    change([id], () => had.get(`${byPress} ${id}`));
  }
  return still;
};
/** A colleague changes them, which leaves another mark. */
const colleague = (field, ids, patch) => mark("colleague", field, ids, patch);
const recorded =
  (field) =>
  ({ notRecordedFields }) => ({
    notRecordedFields: notRecordedFields.filter((name) => name !== field),
  });
const EFFECTS = {
  "crm/putBack:putBack": ({ field, press: id, travellerIds }) => {
    server.meanwhile?.();
    const changedIds = takeBack(id, field, travellerIds);
    return {
      changed: changedIds.length,
      changedIds,
      kept: travellerIds.length - changedIds.length,
    };
  },
  "crm/rooms:confirmRoomTypes": ({ people, press: pressId }) => {
    const travellerIds = people.map(({ id }) => id);
    mark(pressId, "roomType", travellerIds, recorded("roomType"));
    return { people: travellerIds.length, travellerIds };
  },
  "crm/rooms:setTravelling": ({ press: pressId, travellerId, travelling, undoes }) => {
    server.meanwhile?.(travellerId);
    if (undoes) {
      return { changed: takeBack(undoes, "going", [travellerId]).length > 0, travelling };
    }
    const { cancellation } = server.people.find(({ id }) => id === travellerId);
    const changed = cancellation === travelling;
    mark(changed ? pressId : "again", "going", [travellerId], () => ({
      cancellation: !travelling,
    }));
    return { changed, travelling };
  },
  "crm/travellers:removeMany": ({ seenVersions = {}, travellerIds }) => {
    for (const { id, version } of server.people) {
      if (seenVersions[id] && seenVersions[id] !== version) {
        throw new Error("Some of these people were changed meanwhile.");
      }
    }
    server.people = server.people
      .filter(({ id }) => !travellerIds.includes(id))
      // A guardian who goes is taken off their children, as on the real server.
      .map((person) =>
        person.guardians?.some(({ id }) => travellerIds.includes(id))
          ? { ...person, guardians: [], version: `${person.version}, later` }
          : person
      );
  },
  "crm/travellers:updateMany": ({ press: pressId, travellerIds, ...values }) => {
    const [field] = Object.keys(values);
    mark(pressId, field, travellerIds, (person) => ({
      ...values,
      ...recorded("foodPreference")(person),
    }));
    return { changed: travellerIds.length, changedIds: travellerIds };
  },
  "crm/visa:setMany": ({ press: pressId, status, travellerIds }) => {
    mark(pressId, "visaStatus", travellerIds, () => ({ visaStatus: status }));
    return { changed: travellerIds.length, changedIds: travellerIds };
  },
};
const group = () => ({
  batchCode: "",
  extraBeds: 0,
  hasHotel: true,
  roomEach: null,
  rooms: [],
  travelBatchId: null,
  waiting: server.people.map(({ fullName, id, notRecordedFields, roomType }) => ({
    fullName,
    id,
    reason: "nobody_to_share_with",
    roomType,
    roomTypeConfirmed: !notRecordedFields.includes("roomType"),
  })),
});
const rooms = () => ({
  automatic: true,
  fillOffered: false,
  groups: server.groups ?? [group()],
  notice: null,
  runs: [],
  tooManyPeople: false,
});

mock.module("convex/react", () => ({
  useAction: () => nothing,
  useMutation: (reference) => {
    const name = getFunctionName(reference);
    return (args) => {
      if (server.calls.length >= server.stopsAfter) {
        // The window is closed here: the answer never comes.
        return new Promise(nothing);
      }
      server.calls.push({ args, name });
      return Promise.resolve(EFFECTS[name]?.(args) ?? null);
    };
  },
  usePaginatedQuery: () => ({ loadMore: nothing, results: server.people, status: "Exhausted" }),
  useQuery: (reference) =>
    getFunctionName(reference).endsWith(":getTripRooms") ? rooms() : undefined,
}));

let container;
let parts;
let root;
let several = false;
let staffId = "staff_1";

beforeAll(async () => {
  for (const name of Object.getOwnPropertyNames(dom.window)) {
    if (!(name in globalThis) || ["Event", "MouseEvent", "localStorage"].includes(name)) {
      Object.defineProperty(globalThis, name, {
        configurable: true,
        value: dom.window[name],
        writable: true,
      });
    }
  }
  dom.window.matchMedia = () => ({
    addEventListener: nothing,
    matches: false,
    removeEventListener: nothing,
  });
  dom.window.HTMLElement.prototype.scrollIntoView = nothing;
  globalThis.matchMedia = dom.window.matchMedia;
  globalThis.IntersectionObserver = class {
    observe = nothing;
    disconnect = nothing;
  };
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const loaded = await Promise.all([
    import("react-dom/client"),
    import("../PortalAccessContext"),
    import("../PortalConfirmDialog"),
    import("../PortalToast"),
    import("./manyChange"),
    import("./operationsContext"),
    import("./panels/RoomsPanel"),
    import("./panels/VisasPanel"),
    import("./people/PeoplePanels"),
    import("./people/PeopleTable"),
    import("./people/peopleState"),
  ]);
  parts = Object.assign({}, ...loaded);
});

const close = async () => {
  await act(async () => root.unmount());
  container.remove();
};
const openPage = async (what = "table") => {
  container = document.body.appendChild(document.createElement("div"));
  root = parts.createRoot(container);
  await render(what);
};
function Page({ what }) {
  const panel = { id: "", trip: TRIP };
  if (what === "visas") {
    return <parts.VisasPanel {...panel} />;
  }
  if (what === "rooms") {
    return <parts.RoomsPanel {...panel} />;
  }
  const lines = server.people.map((person) => ({ person, trip: TRIP }));
  return (
    <>
      <parts.PeopleTable isWhole lines={lines} tableKey="jobCards_1" trip={TRIP} />
      {several ? <parts.SeveralPanel id="jobCards_1" /> : null}
    </>
  );
}
const render = (what = "table") =>
  act(async () =>
    root.render(
      <parts.PortalAccessProvider access={{ allowed: true, permissions: [], roles: [], staffId }}>
        <parts.PortalToastProvider>
          <parts.PortalConfirmProvider>
            <parts.OperationsContext
              value={{
                finish: ({ message }) => finished.push(message),
                isLeft: () => false,
                open: nothing,
                reader: { canEdit: true, readsPassports: true, seesVisas: true },
                today: "2027-01-04",
                trips: [],
              }}
            >
              <Page what={what} />
            </parts.OperationsContext>
          </parts.PortalConfirmProvider>
        </parts.PortalToastProvider>
      </parts.PortalAccessProvider>
    )
  );
beforeEach(() => {
  window.localStorage.clear();
  server.calls = [];
  server.groups = null;
  server.meanwhile = null;
  finished.length = 0;
  server.people = Array.from({ length: MANY }, (_, index) => personOf(index));
  server.stopsAfter = Number.POSITIVE_INFINITY;
  several = false;
  staffId = "staff_1";
  parts.changePeopleView("jobCards_1", { chosen: new Set(), filters: {}, search: "" });
});
afterEach(close);

const text = () => container.textContent;
const question = () => document.querySelector('[role="alertdialog"]');
const press = async (words, inside = document) => {
  const button = [...inside.querySelectorAll("button")].find(
    (one) => one.textContent.trim() === words
  );
  await act(async () => button.click());
};
const choose = (...ids) =>
  act(async () => parts.changePeopleView("jobCards_1", { chosen: new Set(ids) }));
const chooseAll = () => choose(...server.people.map(({ id }) => id));
const answer = async (words) => {
  await until(question);
  await press(words, question());
  await until(() => !question());
};
const settle = async (what) => {
  await until(() => server.calls.length > 0);
  await act(async () => new Promise((resolve) => setTimeout(resolve, 60)));
  await render(what);
};
/** As another window finds it, some time after this one went silent: under an id this one does not know. */
const asAnotherWindow = (noted) => {
  const id = "gone";
  for (const [key, person] of [...had]) {
    if (key.startsWith(noted.id)) {
      had.set(key.replace(noted.id, id), person);
    }
  }
  server.people = server.people.map((person) => ({
    ...person,
    changedBy: Object.fromEntries(
      Object.entries(person.changedBy).map(([field, byPress]) => [
        field,
        byPress === noted.id ? id : byPress,
      ])
    ),
  }));
  window.localStorage.setItem(KEY, JSON.stringify([{ ...noted, aliveAt: 1, id }]));
};
const out = () => server.people.filter(({ cancellation }) => cancellation).length;

describe("Not travelling", () => {
  test("asks with the number, does nothing on Cancel, and has a way back that stays", async () => {
    await openPage();
    await chooseAll();
    await press("Not travelling");
    await until(question);
    expect(question().textContent).toContain("12 people not travelling?");
    expect(question().textContent).toContain("12 people leave every sheet, count and room.");
    await answer("Cancel");
    expect(server.calls).toEqual([]);

    await press("Not travelling");
    await answer("Not travelling");
    await settle();
    expect(out()).toBe(12);
    // The page is closed and opened again: the way back is still there.
    await close();
    await openPage();
    expect(text()).toContain("Not travelling: 12 people.");
    await press("Travelling again");
    await until(question);
    expect(question().textContent).toContain("Who had a room may get another one.");
    await answer("Travelling again");
    await settle();
    expect(out()).toBe(0);
    expect(text()).not.toContain("Not travelling: 12");
  });

  test("closed half way, the page says how many were done and takes back only those", async () => {
    server.stopsAfter = 5;
    await openPage();
    await chooseAll();
    await press("Not travelling");
    await answer("Not travelling");
    await settle();
    await close();
    server.stopsAfter = Number.POSITIVE_INFINITY;
    server.calls = [];
    // As another window finds it, some time after this one went silent.
    const [noted] = JSON.parse(window.localStorage.getItem(KEY));
    asAnotherWindow(noted);
    await openPage();
    expect(text()).toContain(
      "Stopped on the way. Not travelling: 5 of 12 people. Look at the other 7."
    );
    await press("Travelling again");
    await settle();
    expect(server.calls.map(({ args }) => args.travellerId)).toEqual([
      "t-0",
      "t-1",
      "t-2",
      "t-3",
      "t-4",
    ]);
    expect(out()).toBe(0);
  });

  test("whoever a colleague marked since the press stopped is not brought back", async () => {
    server.stopsAfter = 2;
    await openPage();
    await chooseAll();
    await press("Not travelling");
    await answer("Not travelling");
    await settle();
    await close();
    const [noted] = JSON.parse(window.localStorage.getItem(KEY));
    expect(noted.people).toHaveLength(12);
    asAnotherWindow(noted);
    colleague("going", ["t-7"], () => ({ cancellation: true }));
    server.stopsAfter = Number.POSITIVE_INFINITY;
    server.calls = [];
    await openPage();
    expect(text()).toContain("Not travelling: 2 of 12 people. Look at the other 10.");
    // The way back stops after one of the two. A colleague marks that one again, for a reason of their own.
    server.stopsAfter = 1;
    await press("Travelling again");
    await settle();
    await close();
    colleague("going", ["t-0"], () => ({ cancellation: true }));
    server.stopsAfter = Number.POSITIVE_INFINITY;
    server.calls = [];
    await openPage();
    await press("Travelling again");
    await settle();
    expect(server.calls.map(({ args }) => args.travellerId)).toEqual(["t-1"]);
    expect(server.people.filter(({ cancellation }) => cancellation).map(({ id }) => id)).toEqual([
      "t-0",
      "t-7",
    ]);
  });

  test("whoever a colleague marks while the press still runs is not brought back", async () => {
    server.meanwhile = (travellerId) => {
      if (travellerId === "t-3") {
        colleague("going", ["t-9"], () => ({ cancellation: true }));
      }
    };
    await openPage();
    await chooseAll();
    await press("Not travelling");
    await answer("Not travelling");
    await settle();
    expect(out()).toBe(12);
    expect(text()).toContain("Not travelling: 11 people.");
    server.meanwhile = null;
    await press("Travelling again");
    await answer("Travelling again");
    await settle();
    expect(server.people.filter(({ cancellation }) => cancellation).map(({ id }) => id)).toEqual([
      "t-9",
    ]);
  });

  test("only who pressed hears of it on a shared computer, and after a week it is cleared", async () => {
    await openPage();
    await chooseAll();
    await press("Not travelling");
    await answer("Not travelling");
    await settle();
    expect(text()).toContain("Not travelling: 12 people.");
    await close();
    staffId = "staff_2";
    await openPage();
    expect(text()).not.toContain("Not travelling: 12 people.");
    const [noted] = JSON.parse(window.localStorage.getItem(KEY));
    await act(async () => parts.clearOldChanges());
    expect(JSON.parse(window.localStorage.getItem(KEY))).toHaveLength(1);
    const old = { ...noted, at: Date.now() - 8 * 86_400_000 };
    window.localStorage.setItem(KEY, JSON.stringify([old]));
    await act(async () => parts.clearOldChanges());
    expect(JSON.parse(window.localStorage.getItem(KEY))).toEqual([]);
  });

  test("while another window still changes them, nothing is said", async () => {
    mark("other", "going", ["t-0"], () => ({ cancellation: true }));
    const going = {
      at: Date.now(),
      by: staffId,
      field: "going",
      isFinished: false,
      people: server.people.map(({ id }) => id),
      value: "false",
    };
    window.localStorage.setItem(
      KEY,
      JSON.stringify([{ ...going, aliveAt: Date.now(), id: "other", label: "Not travelling" }])
    );
    await openPage();
    expect(text()).not.toContain("Not travelling:");
    expect(text()).not.toContain("Stopped");
  });

  test("everybody chosen is out: Travelling again; up to 10 people it asks nothing", async () => {
    change(["t-3", "t-4"], () => ({ cancellation: true }));
    await openPage();
    await choose("t-3", "t-4");
    expect(text()).not.toContain("Not travelling:");
    await press("Travelling again");
    expect(question()).toBeNull();
    await settle();
    expect(out()).toBe(0);
  });
});

test("Delete always asks; closed half way it says how many are gone, and offers no way back", async () => {
  await openPage();
  await choose("t-0", "t-1");
  await press("Delete");
  await until(question);
  expect(question().textContent).toContain("Delete 2 people?");
  await answer("Cancel");
  expect(server.calls).toEqual([]);
  // As a page leaves it that was closed after the first part.
  const people = server.people.map(({ id }) => id);
  server.people = server.people.slice(4);
  window.localStorage.setItem(
    KEY,
    JSON.stringify([
      {
        aliveAt: 1,
        at: Date.now(),
        by: staffId,
        field: "deleted",
        id: "x",
        isFinished: false,
        label: "Deleted",
        people,
        value: null,
      },
    ])
  );
  await render();
  await close();
  await openPage();
  expect(text()).toContain("Stopped on the way. Deleted: 4 of 12 people, the other 8 not.");
  expect(text()).not.toContain("Take it back");
  await press("Close");
  expect(text()).not.toContain("Stopped on the way");
});

test("A change taken back gives everybody their own value, and leaves who was changed since", async () => {
  several = true;
  await openPage();
  await chooseAll();
  const was = server.people.map(({ foodPreference, notRecordedFields }) => [
    foodPreference,
    notRecordedFields.includes("foodPreference"),
  ]);
  const { noteManyChange } = parts;
  await act(async () => {
    await noteManyChange(
      {
        by: staffId,
        field: "foodPreference",
        label: "Food: Jain",
        people: server.people.map(({ id }) => id),
        value: "Jain",
      },
      async (pressId, onReached) => {
        const travellerIds = server.people.map(({ id }) => id);
        EFFECTS["crm/travellers:updateMany"]({
          foodPreference: "Jain",
          press: pressId,
          travellerIds,
        });
        await onReached(travellerIds);
      }
    );
  });
  // Somebody changes one of them again.
  colleague("foodPreference", ["t-5"], () => ({ foodPreference: "Vegan" }));
  await render();
  expect(text()).toContain("Food: Jain: 11 people.");
  await press("Take it back");
  await until(question);
  expect(question().textContent).toContain("Take it back for 11 people?");
  await answer("Take it back");
  await settle();
  expect(
    server.people.map(({ foodPreference, notRecordedFields }) => [
      foodPreference,
      notRecordedFields.includes("foodPreference"),
    ])
  ).toEqual(was.map((one, index) => (index === 5 ? ["Vegan", false] : one)));
});

test("It says whom it put back and names who was changed meanwhile, and another trip keeps its way back", async () => {
  await openPage();
  await act(async () => {
    await parts.noteManyChange(
      {
        by: staffId,
        field: "travelHub",
        label: "Leaves from: Pune",
        people: [...server.people.map(({ id }) => id), "of-another-trip"],
        value: "Pune",
      },
      (pressId, onReached) => {
        const travellerIds = server.people.map(({ id }) => id);
        EFFECTS["crm/travellers:updateMany"]({ press: pressId, travelHub: "Pune", travellerIds });
        onReached(travellerIds);
      }
    );
  });
  await render();
  // Between the question and the write a colleague says the same word for one of them.
  server.meanwhile = () => colleague("travelHub", ["t-4"], () => ({ travelHub: "Pune" }));
  await press("Take it back");
  await answer("Take it back");
  await settle();
  expect(document.body.textContent).toContain(
    "Taken back for 11 people. Guest 04 was changed since then, so the newer value stays."
  );
  expect(server.people.filter(({ travelHub }) => travelHub).map(({ id }) => id)).toEqual(["t-4"]);
  const [left] = JSON.parse(window.localStorage.getItem(KEY));
  expect(left.people).toEqual(["of-another-trip"]);
  expect(text()).not.toContain("Leaves from: Pune:");
});

test("A press whose answer got lost can be taken back, and twenty presses of others push nobody out", async () => {
  await openPage();
  const note = (by, people, work) =>
    parts.noteManyChange({ by, field: "travelHub", label: "Hub", people, value: "Pune" }, work);
  await act(async () => {
    await note(staffId, ["t-0"], (pressId) => {
      EFFECTS["crm/travellers:updateMany"]({
        press: pressId,
        travelHub: "Pune",
        travellerIds: ["t-0"],
      });
      throw new Error("The answer got lost");
    }).catch(nothing);
    await Promise.all(
      Array.from({ length: 25 }, (_, index) => note("staff_2", [`x-${index}`], nothing))
    );
  });
  await render();
  expect(text()).toContain("Hub: 1 person.");
  expect(JSON.parse(window.localStorage.getItem(KEY))).toHaveLength(21);
  await press("Take it back");
  await settle();
  expect(server.people[0].travelHub).toBe("");
});

test("A page that stays open for a week offers it no longer", async () => {
  await openPage();
  await act(async () => {
    await parts.noteManyChange(
      { by: staffId, field: "travelHub", label: "Hub", people: ["t-0"], value: "Pune" },
      (pressId) =>
        EFFECTS["crm/travellers:updateMany"]({
          press: pressId,
          travelHub: "Pune",
          travellerIds: ["t-0"],
        })
    );
  });
  await render();
  expect(text()).toContain("Hub: 1 person.");
  const { now } = Date;
  Date.now = () => now() + 7 * 86_400_000 + 1000;
  await render();
  Date.now = now;
  expect(text()).not.toContain("Hub: 1 person.");
});

test("All applied for asks with the number, and each visa goes back to what it was", async () => {
  await openPage("visas");
  await press("All applied for");
  await until(question);
  expect(question().textContent).toContain("12 visas applied for?");
  await answer("Cancel");
  expect(server.calls).toEqual([]);
  await press("All applied for");
  await answer("All applied for");
  await settle("visas");
  expect(new Set(server.people.map(({ visaStatus }) => visaStatus))).toEqual(
    new Set(["Submitted"])
  );
  expect(text()).toContain("Visa: Applied: 12 people.");
  await press("Take it back");
  await answer("Take it back");
  await settle("visas");
  expect(server.people.map(({ visaStatus }) => visaStatus)).toEqual(
    Array.from({ length: MANY }, (_, index) => personOf(index).visaStatus)
  );
});

test("The kind of room said to be right for many asks first, and can be a guess again", async () => {
  server.people = server.people.map((person) => ({ ...person, notRecordedFields: ["roomType"] }));
  await openPage("rooms");
  await press("Confirm for everybody");
  await until(question);
  expect(question().textContent).toContain("Right for 12 people?");
  await answer("Confirm");
  await settle("rooms");
  await close();
  await openPage();
  expect(text()).toContain("Kind of room confirmed: 12 people.");
  await press("Take it back");
  await answer("Take it back");
  await settle();
  expect(server.people.every(({ notRecordedFields }) => notRecordedFields[0] === "roomType")).toBe(
    true
  );
});

test("A room each asks for two people as well, and says the number", async () => {
  server.people = server.people.slice(0, 2);
  await openPage("rooms");
  await press("Give 2 people a room each");
  await until(question);
  expect(question().textContent).toContain("Give 2 people a room each?");
  await answer("Cancel");
  expect(server.calls).toEqual([]);
});

describe("Moving somebody in a long list of rooms", () => {
  const room = (index, people, beds = 2) => ({
    beds,
    kind: "Twin",
    people: people.map((fullName, at) => ({
      extraBed: false,
      fullName,
      id: `r-${index}-${at}`,
      isMinor: false,
      roomTypeConfirmed: true,
    })),
    room: `Room ${index}`,
    toLookAt: false,
  });
  const cards = () => [...container.querySelectorAll(".ops-rooms > li")];
  const typeSearch = (words) =>
    act(() => {
      const field = container.querySelector("input");
      const { set } = Object.getOwnPropertyDescriptor(
        dom.window.HTMLInputElement.prototype,
        "value"
      );
      set.call(field, words);
      field.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });

  test("full rooms say so and cannot be pressed, those with a free bed come first", async () => {
    const full = Array.from({ length: 13 }, (_, index) =>
      room(index, [`Full ${index}A`, `Full ${index}B`])
    );
    server.groups = [{ ...group(), rooms: [...full, room(13, ["Lone Guest"])] }];
    await openPage("rooms");
    await typeSearch("lone");
    expect(cards().map((card) => card.querySelector("b")?.textContent)).toEqual(["Room 13"]);
    await typeSearch("nobody like this");
    expect(text()).toContain("No room and nobody by that name.");
    await typeSearch("");
    await press("Guest 00");
    const [first, second] = cards();
    expect(first.textContent).toContain("Room 13");
    expect(first.querySelector("button")).not.toBeNull();
    expect(second.textContent).toContain("Full");
    expect(second.querySelector("button")).toBeNull();
  });

  test("a child may still ask for the extra bed in a full room", async () => {
    server.groups = [
      {
        ...group(),
        rooms: [room(1, ["Full A", "Full B"])],
        waiting: group()
          .waiting.slice(0, 1)
          .map((one) => ({ ...one, isMinor: true })),
      },
    ];
    await openPage("rooms");
    await press("Guest 00");
    expect(cards()[0].querySelector("button")).not.toBeNull();
  });
});

test("Filling again names the whole trip and everybody in it who waits", async () => {
  const waiting = group().waiting.map((one) => ({ ...one, reason: "left_out_by_staff" }));
  server.groups = [
    { ...group(), waiting },
    { ...group(), batchCode: "B2", travelBatchId: "batch_2", waiting: waiting.slice(0, 3) },
  ];
  await openPage("rooms");
  await press("Fill the rooms of the whole trip again");
  await until(question);
  expect(question().textContent).toContain("Fill the rooms of the whole trip, 15 people?");
  expect(question().textContent).toContain("15 people in all groups of this trip have no room.");
  await answer("Cancel");
  expect(server.calls).toEqual([]);
});

test("Several people are changed and counted only where the value is new", async () => {
  several = true;
  change(["t-0"], () => ({ visaStatus: "Approved" }));
  await openPage();
  await choose("t-0", "t-1", "t-3");
  await act(async () =>
    container
      .querySelector('[data-field-key="value"]')
      .dispatchEvent(new dom.window.MouseEvent("mousedown", { bubbles: true, button: 0 }))
  );
  await act(async () =>
    [...document.querySelectorAll('[role="option"]')]
      .find((option) => option.textContent.trim() === "Granted")
      .click()
  );
  await press("Change 3 people");
  await settle();
  expect(server.calls.map(({ args }) => args)).toEqual([
    { press: expect.any(String), status: "Approved", travellerIds: ["t-1", "t-3"] },
  ]);
  expect(finished).toEqual(["2 people changed. 1 had that already."]);
});

test("Sixty people go in parts, though a guardian is at the top of the list and their child at the end", async () => {
  const [{ id: _first, ...one }] = server.people;
  const guardians = [{ fullName: "Guest 0", id: "t-0" }];
  server.people = Array.from({ length: 60 }, (_, index) => ({
    ...one,
    fullName: `Guest ${index}`,
    guardians: [],
    id: `t-${index}`,
    isMinor: false,
    version: "1",
  }));
  change(["t-59"], () => ({ guardians, isMinor: true }));
  // Grown up since, with the guardian still on the record.
  change(["t-58"], () => ({ guardians, isMinor: false }));
  await openPage();
  await choose(...server.people.map(({ id }) => id));
  await press("Delete");
  await until(question);
  expect(question().textContent).toContain("Delete 60 people?");
  // Held for as long as a delete asks for.
  await act(() => {
    question()
      .querySelector('[data-testid="portal-confirm-hold"]')
      .dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1 }));
  });
  await until(() => server.people.length === 0 || text().includes("then it stopped"));
  expect(server.people.map(({ id }) => id)).toEqual([]);
  expect(text()).not.toContain("changed meanwhile");
});
