import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { JSDOM } from "jsdom";
import { act, useSyncExternalStore } from "react";
import { aMoment, questionIsIn, until } from "@/components/portal/portalTestWaits";

/** The two parts that are lists edited in place, "Contacts" and "Hotels and flights", over a made-up server. */

const nothing = () => undefined;
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citius.test/portal/job-cards?tab=app",
});

const CONTACT = {
  id: "contact-1",
  name: "Lakeside Hospital",
  phone: "+91 194 000 0000",
  role: "Hospital, 10 minutes away",
  shownToTravellers: true,
};
/** What every change of it is made on. */
const { id: _contactId, ...SEEN } = CONTACT;
const HOTEL = {
  address: "Boulevard Road",
  checkInDate: "2027-01-14",
  checkOutDate: "2027-01-18",
  city: "Srinagar",
  clientName: "Himgiri",
  createdAt: "2026-12-01T00:00:00.000Z",
  earlyCheckIn: true,
  id: "hotel-1",
  jobCardId: "job-1",
  jobCode: "JC/1",
  lateCheckout: false,
  mapPlace: "",
  name: "Chinar Lake Resort",
  phone: "",
  specialInstructions: "Keep the rate off the bill",
  travelBatchId: null,
  travellerNote: "",
};
const MANAGER = {
  id: "manager-1",
  name: "Rohan Mehta",
  phone: "+91 98200 00000",
  reportingInstructions: "",
  travelBatchId: null,
};
const GROUPS = [
  { code: "SRI-A", id: "batch-a" },
  { code: "SRI-B", id: "batch-b" },
];
const flight = (id, over) => ({
  cancelled: 0,
  groupCode: null,
  hiddenBy: null,
  id,
  isFor: 90,
  legs: [
    {
      airline: "Skyline",
      arriveTime: "11:05",
      date: "2027-01-14",
      dateLabel: null,
      departTime: "08:15",
      flightNumber: `SK ${id}`,
      from: "Mumbai",
      id: `leg-${id}`,
      to: "Srinagar",
    },
  ],
  route: "BOM-SXR",
  seenBy: 90,
  seenIn: [null],
  ...over,
});
const people = (count) =>
  Array.from({ length: count }, (_, index) => ({
    fullName: `Traveller ${String(index + 1).padStart(2, "0")}`,
    groupCode: null,
    id: `traveller-${index + 1}`,
    isCancelled: false,
  }));
const flights = (over) => ({
  clashing: { count: 0, travellers: [] },
  flights: [flight("214")],
  groups: [],
  travelling: 90,
  without: { count: 0, travellers: [] },
  ...over,
});

const calls = [];
const listeners = new Set();
/** What the server sends, by function name. A list of pages is loading while it is undefined. */
let sent;
/** The server's answer to a command, by its name. */
let answers;
let parts;
let root;
let host;

const tell = () => {
  for (const listener of listeners) {
    listener();
  }
};
/** Does it, and lets what follows from it happen. */
const settled = (change) =>
  act(() => {
    change();
    return Promise.resolve();
  });
const send = (over) =>
  settled(() => {
    Object.assign(sent, over);
    tell();
  });
const follow = (read) =>
  useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, read);
const setOnline = (online) =>
  settled(() => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: online });
    window.dispatchEvent(new window.Event(online ? "online" : "offline"));
  });

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: dom.window.navigator,
  });
  for (const name of [
    "document",
    "Element",
    "Event",
    "HTMLAnchorElement",
    "HTMLButtonElement",
    "HTMLElement",
    "HTMLInputElement",
    "HTMLTextAreaElement",
    "KeyboardEvent",
    "MouseEvent",
    "MutationObserver",
    "Node",
    "PointerEvent",
    "SVGElement",
  ]) {
    globalThis[name] = dom.window[name];
  }
  globalThis.ResizeObserver = class {
    disconnect = nothing;
    observe = nothing;
    unobserve = nothing;
  };
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(() => callback(performance.now()), 5);
  globalThis.cancelAnimationFrame = clearTimeout;
  dom.window.Element.prototype.getClientRects = () => [{}];
  dom.window.HTMLElement.prototype.scrollIntoView = nothing;
  dom.window.matchMedia = (media) => ({
    addEventListener: nothing,
    matches: false,
    media: String(media),
    removeEventListener: nothing,
  });
  globalThis.matchMedia = dom.window.matchMedia;
  mock.module("next/navigation", () => ({
    usePathname: () => "/portal/job-cards",
    useRouter: () => ({ push: nothing, replace: nothing }),
    useSearchParams: () => new URLSearchParams(),
  }));
  mock.module("convex/react", () => ({
    useMutation: (reference) => (args) => {
      const [, name] = getFunctionName(reference).split(":");
      calls.push([name, args]);
      const answer = answers[name] ?? (() => ({ id: "new-1" }));
      return Promise.resolve().then(() => answer(args));
    },
    usePaginatedQuery: (reference, args) => {
      const results = follow(() => sent[getFunctionName(reference)]);
      return {
        loadMore: nothing,
        results: results ?? [],
        status: results && args !== "skip" ? "Exhausted" : "LoadingFirstPage",
      };
    },
    useQuery: (reference) => follow(() => sent[getFunctionName(reference)]),
  }));
  const loaded = await Promise.all([
    import("react-dom/client"),
    import("@/components/portal/PortalConfirmDialog"),
    import("@/components/portal/PortalToast"),
    import("../partPlace"),
    import("./contacts/ContactsPart"),
    import("./hotels-flights/HotelsFlightsPart"),
  ]);
  parts = Object.assign({}, ...loaded, {
    contacts: loaded[4].default,
    "hotels-flights": loaded[5].default,
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  calls.length = 0;
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
});
afterAll(() => dom.window.close());

async function open(part, over) {
  answers = {};
  sent = {
    "crm/jobCards:listTravelBatches": GROUPS.map(({ code, id }) => ({ batchCode: code, id })),
    "crm/ops:listHotels": [HOTEL],
    "crm/ops:listTourManagers": [MANAGER],
    "crm/travellerAppParts:flights": flights(),
    "crm/tripContacts:list": [CONTACT],
    ...over,
  };
  host = document.body.appendChild(document.createElement("div"));
  root = parts.createRoot(host);
  const { [part]: Part, PartPlaceContext, PortalConfirmProvider, PortalToastProvider } = parts;
  const place = {
    full: false,
    jobCardId: "job-1",
    jobCode: "JC/1",
    jobName: "Himgiri",
    page: false,
    part,
    title: part,
  };
  await act(async () =>
    root.render(
      <PortalToastProvider>
        <PortalConfirmProvider>
          <PartPlaceContext value={place}>
            <Part />
          </PartPlaceContext>
        </PortalConfirmProvider>
      </PortalToastProvider>
    )
  );
}
const openContacts = (contacts = [CONTACT], over = {}) =>
  open("contacts", { "crm/tripContacts:list": contacts, ...over });
const openHotels = (hotels = [HOTEL], over = {}) =>
  open("hotels-flights", { "crm/ops:listHotels": hotels, ...over });
const openFlights = (over) =>
  open("hotels-flights", { "crm/travellerAppParts:flights": flights(over) });

const named = (name, kind = 'button, [role="switch"]') =>
  [...document.querySelectorAll(kind)].find(
    (one) => (one.getAttribute("aria-label") ?? one.textContent.trim()) === name
  );
const click = (one) =>
  settled(() => {
    one.focus();
    one.click();
  });
const press = (name) => click(named(name));
const field = (label) =>
  [...host.querySelectorAll("input, textarea")].find((input) =>
    [...(input.labels ?? [])].some(({ textContent }) => textContent.trim().startsWith(label))
  );
const type = (label, value) =>
  settled(() => {
    const input = field(label);
    const { set } = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value");
    set.call(input, value);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
const inMenu = async (name, item) => {
  await press(`More actions for ${name}`);
  await until(() => named(item, '[role="menuitem"]'));
  await click(named(item, '[role="menuitem"]'));
};
const form = () => host.querySelector("form");
const text = () => host.textContent;
const phone = () => host.querySelector('[data-testid="traveller-phone"]').textContent;
/** The red line that belongs to a field, as a screen reader finds it. */
const messageOf = (label) =>
  (field(label).getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => document.getElementById(id))
    .filter((line) => line?.className.includes("text-portal-danger"))
    .map(({ textContent }) => textContent)
    .join(" ");
const alertText = () => host.querySelector('[role="alert"]')?.textContent ?? "";

describe("Contacts", () => {
  test("a new contact is refused empty, then added with the number as it was typed", async () => {
    await openContacts([]);
    expect(text()).toContain("No contact yet.");
    await press("Add a contact");
    await press("Add contact");
    expect(calls).toEqual([]);
    expect(text()).toContain("Enter a phone number");
    expect(document.activeElement).toBe(field("Name"));

    await type("Name", "Bilal Ahmad");
    await type("Phone number", "+91 (0)194 - 000");
    await type("What they help with", "Local agent");
    await press("Add contact");
    expect(calls).toEqual([
      [
        "save",
        {
          jobCardId: "job-1",
          name: "Bilal Ahmad",
          phone: "+91 (0)194 - 000",
          role: "Local agent",
          shownToTravellers: true,
        },
      ],
    ]);
    expect(form()).toBeNull();
    expect(document.activeElement).toBe(named("Add a contact"));
  });

  test("the server's refusal stands under its field and the text stays", async () => {
    await openContacts();
    answers.save = () => {
      throw new Error("Enter one phone number, digits only");
    };
    await inMenu(CONTACT.name, "Edit");
    await type("Phone number", "ask the desk");
    await press("Save");
    expect(field("Phone number").value).toBe("ask the desk");
    expect(document.activeElement).toBe(field("Phone number"));
    expect(form().textContent).toContain("Enter one phone number, digits only");
  });

  test("every empty or wrong field says so at once, with the focus on the first", async () => {
    await openContacts([]);
    await press("Add a contact");
    await press("Add contact");
    expect(messageOf("Name")).toBe("Enter a name");
    expect(messageOf("Phone number")).toBe("Enter a phone number");
    expect(messageOf("What they help with")).toBe("Say what they help with");
    expect(document.activeElement).toBe(field("Name"));

    await type("Phone number", "ask the desk");
    await press("Add contact");
    expect(messageOf("Name")).toBe("Enter a name");
    expect(messageOf("Phone number")).toStartWith("Enter one phone number");
    expect(messageOf("What they help with")).toBe("Say what they help with");
    expect(document.activeElement).toBe(field("Name"));

    // A message goes once its own field is right; the others stay.
    await type("Name", "Bilal Ahmad");
    await until(() => !messageOf("Name"));
    expect(messageOf("Phone number")).toStartWith("Enter one phone number");
    await press("Add contact");
    expect(document.activeElement).toBe(field("Phone number"));
    await type("Phone number", "112");
    await type("What they help with", "Emergency");
    expect(calls).toEqual([]);
    await press("Add contact");
    expect(calls).toHaveLength(1);
  });

  test("hiding a contact takes it off the phone, and a refusal puts it back", async () => {
    await openContacts();
    const shown = named(`Travellers see ${CONTACT.name}`);
    expect(phone()).toContain(CONTACT.name);
    answers.save = () => {
      throw new Error("Refused");
    };
    await press(`Travellers see ${CONTACT.name}`);
    expect(calls[0][1]).toMatchObject({
      contactId: "contact-1",
      seen: SEEN,
      shownToTravellers: false,
    });
    expect(shown.getAttribute("aria-checked")).toBe("true");
    expect(alertText()).not.toBe("");
    await send({ "crm/tripContacts:list": [{ ...CONTACT, shownToTravellers: false }] });
    expect(phone()).not.toContain(CONTACT.name);
  });

  test("offline, hiding a contact says so and leaves it on the phone", async () => {
    await openContacts();
    await setOnline(false);
    await press(`Travellers see ${CONTACT.name}`);
    expect(alertText()).toContain("offline");
    expect(named(`Travellers see ${CONTACT.name}`).getAttribute("aria-checked")).toBe("true");
    expect(calls).toEqual([]);
    await setOnline(true);
    await press(`Travellers see ${CONTACT.name}`);
    expect(calls).toHaveLength(1);
  });

  test("removing asks first, says who loses the number, and leaves the focus in the list", async () => {
    await openContacts();
    answers.remove = () => {
      sent["crm/tripContacts:list"] = [];
      tell();
      return null;
    };
    await inMenu(CONTACT.name, "Remove");
    await until(questionIsIn);
    const question = document.querySelector('[role="alertdialog"]');
    expect(question.textContent).toContain("Travellers and tour managers no longer see");
    expect(calls).toEqual([]);
    const hold = document.querySelector('[data-testid="portal-confirm-hold"]');
    await act(async () =>
      hold.dispatchEvent(new window.KeyboardEvent("keydown", { bubbles: true, key: " " }))
    );
    await until(() => calls.length > 0 && !document.querySelector('[role="alertdialog"]'));
    expect(calls).toEqual([["remove", { contactId: "contact-1", jobCardId: "job-1", seen: SEEN }]]);
    const list = host.querySelector('ul[aria-label="Contacts"]');
    await until(() => document.activeElement === list);
    expect(document.activeElement).toBe(list);
  });

  test("a field two people changed waits for a choice; the other text stays", async () => {
    await openContacts();
    await inMenu(CONTACT.name, "Edit");
    await type("Name", "City Hospital");
    await type("Phone number", "108");
    await send({ "crm/tripContacts:list": [{ ...CONTACT, phone: "112" }] });
    expect(alertText()).toContain("theirs is “112”, yours is “108”");
    await press("Save");
    expect(calls).toEqual([]);
    await press("Use theirs");
    expect(field("Phone number").value).toBe("112");
    expect(field("Name").value).toBe("City Hospital");
    expect(document.activeElement).toBe(named("Save"));
    await press("Save");
    expect(calls[0][1]).toMatchObject({ name: "City Hospital", phone: "112" });
  });

  test("a save that crossed someone else's is refused, and the text stays to choose with", async () => {
    await openContacts();
    await inMenu(CONTACT.name, "Edit");
    await type("Phone number", "108");
    // Theirs is saved, and this page has not heard of it yet.
    answers.save = () => {
      throw new Error("Someone else changed this contact meanwhile, so yours is not saved.");
    };
    await press("Save");
    expect(calls[0][1]).toMatchObject({ phone: "108", seen: SEEN });
    expect(alertText()).toContain("Someone else changed this contact");
    expect(field("Phone number").value).toBe("108");

    await send({ "crm/tripContacts:list": [{ ...CONTACT, phone: "112" }] });
    expect(form().textContent).toContain("theirs is “112”, yours is “108”");
    answers.save = undefined;
    await press("Keep mine");
    await press("Save");
    expect(calls[1][1]).toMatchObject({ phone: "108", seen: { ...SEEN, phone: "112" } });
    expect(form()).toBeNull();
  });

  test("a contact someone else removed is added again only on purpose, also with no text changed", async () => {
    await openContacts();
    await inMenu(CONTACT.name, "Edit");
    await send({ "crm/tripContacts:list": [] });
    expect(alertText()).toContain("Someone else removed this contact");
    expect(named("Save")).toBeUndefined();
    expect(calls).toEqual([]);
    await press("Add it again");
    expect(calls).toHaveLength(1);
    expect(calls[0][1]).toMatchObject({ name: CONTACT.name, phone: CONTACT.phone });
    expect(calls[0][1]).not.toHaveProperty("contactId");
    expect(form()).toBeNull();
    expect(document.activeElement).toBe(host.querySelector('ul[aria-label="Contacts"]'));
  });

  test("offline keeps the text and says so; back online it saves", async () => {
    await openContacts();
    await inMenu(CONTACT.name, "Edit");
    await type("Name", "City Hospital");
    await setOnline(false);
    await press("Save");
    expect(calls).toEqual([]);
    expect(alertText()).toContain("You are offline");
    await setOnline(true);
    await press("Save");
    expect(calls[0][1]).toMatchObject({ name: "City Hospital" });
  });

  test("a tour manager who arrives with a group does not close a form that is open", async () => {
    await openContacts([CONTACT], { "crm/jobCards:listTravelBatches": undefined });
    await inMenu(CONTACT.name, "Edit");
    await type("Name", "City Hospital");
    await send({
      "crm/ops:listTourManagers": [
        MANAGER,
        { ...MANAGER, id: "manager-2", travelBatchId: "batch-a" },
      ],
    });
    expect(field("Name").value).toBe("City Hospital");
  });

  test("tour managers stand in the order travellers read them, the first assigned first", async () => {
    // The server's list has the newest first.
    await openContacts([], {
      "crm/ops:listTourManagers": [{ ...MANAGER, id: "manager-2", name: "Kavya Iyer" }, MANAGER],
    });
    expect(phone().indexOf("Rohan Mehta")).toBeLessThan(phone().indexOf("Kavya Iyer"));
  });

  test("an untouched form still closes without saving or asking", async () => {
    await openContacts();
    await inMenu(CONTACT.name, "Edit");
    await press("Save");
    expect(form()).toBeNull();
    await press("Add a contact");
    await press("Cancel");
    expect(form()).toBeNull();
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(calls).toEqual([]);
  });
});

describe("Hotels", () => {
  test("a change sends only what changed, so the office's own fields stay as they were", async () => {
    await openHotels();
    await press(`Edit ${HOTEL.name}`);
    await type("Hotel note", "Heating is on all night");
    await press("Save");
    expect(calls).toEqual([
      [
        "updateHotel",
        {
          answersClash: true,
          hotelId: "hotel-1",
          seen: { travellerNote: "" },
          travellerNote: "Heating is on all night",
        },
      ],
    ]);
    expect(document.activeElement).toBe(named(`Edit ${HOTEL.name}`));
  });

  test("a hotel someone else changed meanwhile says what is saved now, and keeps the typed text", async () => {
    const message = "“Hotel note for travellers” is now Ask at the desk.";
    await openHotels();
    answers = {
      updateHotel: () => ({
        changedMeanwhile: { message, now: { travellerNote: "Ask at the desk" } },
      }),
    };
    await press(`Edit ${HOTEL.name}`);
    await type("Hotel note", "Heating is on all night");
    await press("Save");
    expect(alertText()).toContain(message);
    expect(field("Hotel note").value).toBe("Heating is on all night");
    expect(calls).toHaveLength(1);
  });

  test("a hotel someone else removed comes back whole, and only when asked", async () => {
    await openHotels();
    await press(`Edit ${HOTEL.name}`);
    await type("Address", "Dal Gate");
    await send({ "crm/ops:listHotels": [] });
    expect(alertText()).toContain("This hotel is no longer on the Job Card");
    expect(calls).toEqual([]);
    await press("Add it again");
    expect(calls[0]).toEqual([
      "createHotel",
      {
        address: "Dal Gate",
        checkInDate: "2027-01-14",
        checkOutDate: "2027-01-18",
        city: "Srinagar",
        jobCardId: "job-1",
        mapPlace: "",
        name: HOTEL.name,
        phone: "",
        specialInstructions: "Keep the rate off the bill",
        travelBatchId: "",
        travellerNote: "",
      },
    ]);
    expect(calls[1]).toEqual([
      "updateHotel",
      { earlyCheckIn: true, hotelId: "new-1", lateCheckout: false },
    ]);
    expect(calls).toHaveLength(2);
  });

  test("a date that cannot be read stops the save instead of being dropped", async () => {
    await openHotels([]);
    expect(text()).toContain("No hotel yet.");
    await press("Add a hotel");
    await press("Add hotel");
    expect(text()).toContain("Enter the hotel's name");
    await type("Hotel", "Dal View");
    await type("Check-in", "45/02/2027");
    await settled(() => {
      field("Check-in").focus();
      field("Check-in").blur();
    });
    await press("Add hotel");
    expect(calls).toEqual([]);
    expect(document.activeElement).toBe(field("Check-in"));
    await type("Check-in", "14/01/2027");
    await press("Add hotel");
    expect(calls[0][1]).toMatchObject({ checkInDate: "2027-01-14", name: "Dal View" });
  });

  test("every empty or wrong field says so at once, with the focus on the first", async () => {
    await openHotels([]);
    await press("Add a hotel");
    await type("Check-in", "45/02/2027");
    await settled(() => {
      field("Check-in").focus();
      field("Check-in").blur();
    });
    await type("Phone number", "ask the desk");
    await press("Add hotel");
    expect(messageOf("Hotel")).toBe("Enter the hotel's name");
    expect(messageOf("Check-in")).toBe("Enter a real date as DD/MM/YYYY.");
    expect(messageOf("Phone number")).toStartWith("Enter the number in digits");
    expect(document.activeElement).toBe(field("Hotel"));
    await type("Hotel", "Dal View");
    await type("Phone number", "Desk: +91.194.000.0000");
    await press("Add hotel");
    expect(document.activeElement).toBe(field("Check-in"));
    expect(calls).toEqual([]);
    await type("Check-in", "14/01/2027");
    await press("Add hotel");
    expect(calls).toHaveLength(1);
  });

  test("Cancel and Escape ask before they let go of a date that cannot be read", async () => {
    await openHotels();
    await press(`Edit ${HOTEL.name}`);
    await type("Check-in", "45/02");
    await settled(() => {
      field("Check-in").focus();
      field("Check-in").dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Escape" })
      );
    });
    await until(questionIsIn);
    await press("Keep editing");
    await until(() => !document.querySelector('[role="alertdialog"]'));
    expect(field("Check-in").value).toBe("45/02");
    await press("Cancel");
    await until(questionIsIn);
    await press("Discard changes");
    await until(() => !form());
    expect(calls).toEqual([]);
  });

  test("a list that is read again keeps the form and its text", async () => {
    await openHotels();
    await press(`Edit ${HOTEL.name}`);
    await type("Address", "Dal Gate");
    await send({ "crm/ops:listHotels": undefined });
    expect(field("Address").value).toBe("Dal Gate");
    expect(named("Save")).toBeDefined();
    await aMoment();
    expect(calls).toEqual([]);
  });

  test("a phone shows the hotels of its own group and of the whole trip", async () => {
    await openHotels(
      [HOTEL, { ...HOTEL, id: "hotel-2", name: "Only B Inn", travelBatchId: "batch-b" }],
      { "crm/travellerAppParts:flights": flights({ groups: GROUPS }) }
    );
    expect(text()).toContain("Only SRI-B");
    expect(phone()).toContain(HOTEL.name);
    expect(phone()).not.toContain("Only B Inn");
    await act(async () => host.querySelector('input[value="batch-b"]')?.click());
    if (!phone().includes("Only B Inn")) {
      await press("SRI-B");
    }
    expect(phone()).toContain("Only B Inn");
  });
});

describe("Flights", () => {
  const names = () => host.querySelectorAll('a[aria-label^="Tickets of"]').length;

  test("no flight yet shows the way to the flight sheet", async () => {
    await openFlights({ flights: [], without: { count: 90, travellers: people(50) } });
    expect(text()).toContain("No flight yet.");
    expect(names()).toBe(0);
  });

  test("everyone has a flight", async () => {
    await openFlights();
    expect(text()).toContain("90 of 90 see it");
    expect(text()).toContain("Everyone has a flight.");
    expect(text()).not.toContain("have no flight");
  });

  test("more than fifty without a flight: the true number, and that the names stop at fifty", async () => {
    await openFlights({
      flights: [flight("214", { hiddenBy: "sameDay", isFor: 90, seenBy: 32 })],
      without: { count: 58, travellers: people(50) },
    });
    expect(text()).toContain("58 travellers have no flight");
    // What staff do first is the same on the flight and beside the names, and the sheet is no part of it.
    expect(text().split("on their PNR. Open PNRs")).toHaveLength(3);
    expect(text()).not.toContain("sheet");
    expect(names()).toBe(8);
    expect(text()).not.toContain("The first 50");
    await press("Show 42 more");
    expect(names()).toBe(50);
    expect(document.activeElement.getAttribute("aria-label")).toBe("Tickets of Traveller 09");
    expect(text()).toContain("The first 50 by name.");
  });

  test("a cancelled ticket: a new one is needed, not another flight on the PNR", async () => {
    await openFlights({
      flights: [flight("214", { cancelled: 1, hiddenBy: "cancelled", seenBy: 89 })],
      without: { count: 1, travellers: [{ ...people(1)[0], isCancelled: true }] },
    });
    expect(text()).toContain("1 traveller can't see this flight");
    expect(text()).toContain("If they still fly, they need a new ticket. Open tickets");
    expect(text()).toContain("Ticket cancelled or seat released. Needs a new ticket to fly.");
    expect(text()).not.toContain("on their PNR");
  });

  test("a cancelled ticket among others who miss the flight: said on the flight and at their name", async () => {
    const [asha, ...others] = people(5);
    await openFlights({
      flights: [flight("214", { cancelled: 1, hiddenBy: "seats", seenBy: 85 })],
      without: { count: 5, travellers: [{ ...asha, isCancelled: true }, ...others] },
    });
    expect(text()).toContain("It has seats for others, not for them.");
    expect(text()).toContain(
      "1 of them instead had a ticket cancelled or seat released. If they still fly, they need a new ticket. Open tickets"
    );
    expect(text().split("Ticket cancelled or seat released")).toHaveLength(2);
    expect(text()).toContain(
      "5 travellers have no flightChoose the flight on their PNR. Open PNRs"
    );
  });

  test("a new booking without a flight: its PNR needs one, and nobody is sold a second ticket", async () => {
    await openFlights({
      flights: [flight("214", { hiddenBy: "newBooking", seenBy: 89 })],
      without: { count: 1, travellers: people(1) },
    });
    expect(text()).toContain(
      "Their new booking has no flight yet. Choose the flight on their PNR. Open PNRs"
    );
    expect(text()).not.toContain("new ticket");
    expect(text()).not.toContain("cancelled");
  });

  test("a role without the Travellers list gets the count and no names", async () => {
    await openFlights({
      flights: [flight("214", { hiddenBy: "sameDay", seenBy: 88 })],
      without: { count: 2, travellers: null },
    });
    expect(text()).toContain("2 travellers have no flight");
    expect(text()).toContain("which your role does not include");
    expect(names()).toBe(0);
    expect(text()).not.toContain("by name");
  });

  test("a clash of bookings is told apart from no flight, and leads to that traveller's tickets and seats", async () => {
    await openFlights({
      clashing: { count: 1, travellers: [{ ...people(1)[0], fullName: "Asha & Co" }] },
      flights: [
        flight("214", { hiddenBy: "bookings", seenBy: 89 }),
        flight("300", { hiddenBy: "bookings", isFor: 1, seenBy: 0, seenIn: [] }),
      ],
      without: { count: 2, travellers: people(2) },
    });
    expect(text()).toContain("1 traveller has bookings that clash");
    expect(text()).toContain(
      "Seats or tickets put them on two flights of one day that don't connect"
    );
    expect(text()).toContain("2 travellers have no flight");
    expect(text()).not.toContain("Everyone has a flight");
    expect(text().split("also puts them on another flight that day")).toHaveLength(2);
    const links = [...host.querySelectorAll("a")].map((link) => link.getAttribute("href"));
    expect(links).toContain("/portal/tickets?jc=job-1&q=Asha+%26+Co");
    expect(links).toContain("/portal/seat-allocation?jc=job-1&q=Asha+%26+Co");
    expect(links).toContain("/portal/flights?jc=job-1&tab=pnrs");
    await act(async () => named("See the 1").click());
    expect(document.activeElement.textContent).toBe("1 traveller has bookings that clash");
  });

  test("nobody is called fine while bookings clash", async () => {
    await openFlights({ clashing: { count: 2, travellers: null } });
    expect(text()).toContain("2 travellers have bookings that clash");
    expect(text()).toContain("which your role does not include");
    expect(text()).not.toContain("Everyone has a flight");
  });

  test("a trip too large to count never says that someone can't see a flight", async () => {
    await openFlights({
      flights: [flight("214", { isFor: null, seenBy: null, seenIn: [] })],
      travelling: null,
      without: { count: null, travellers: null },
    });
    expect(text()).toContain("This trip is too large to count who sees which flight");
    expect(text()).not.toContain("can't see");
    expect(text()).not.toContain("no flight");
    expect(text()).not.toContain("Everyone has a flight");
    expect(phone()).not.toContain("SK 214");
  });

  test.each([
    ["bookings", "/portal/tickets?"],
    ["cancelled", "/portal/tickets?"],
    ["newBooking", "/portal/flights?"],
    ["sameDay", "/portal/flights?"],
    ["seats", "/portal/flights?"],
  ])("a flight hidden by %s leads to the page where it is put right", async (hiddenBy, address) => {
    await openFlights({ flights: [flight("214", { hiddenBy, seenBy: 80 })] });
    const ways = [...host.querySelectorAll("li a")].map((way) => way.getAttribute("href"));
    expect(ways.filter((way) => way.startsWith(address) && way.includes("job-1"))).not.toEqual([]);
  });

  test("two flights hidden for one reason explain it once, and a phone never shows both of a day", async () => {
    const hidden = { hiddenBy: "sameDay", isFor: 60, seenIn: ["batch-a"] };
    await openFlights({
      flights: [flight("214", { ...hidden, seenBy: 20 }), flight("300", { ...hidden, seenBy: 40 })],
      groups: GROUPS,
      without: { count: 20, travellers: people(20) },
    });
    expect(text().split("can't see this flight.")).toHaveLength(3);
    expect(text().split("Another flight leaves the same day")).toHaveLength(2);
    expect(phone()).toContain("SK 300");
    expect(phone()).not.toContain("SK 214");
    expect(text()).toContain("this phone shows one");
  });
});
