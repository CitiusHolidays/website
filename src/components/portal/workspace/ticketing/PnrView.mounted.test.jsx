import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { flightDays, flightLines, matchFlightLines } from "./flightSchedule/flightLines";
import { createTicketingDom, mountTicketing } from "./ticketingTestDom";

const dom = createTicketingDom("/portal/flights");
let PnrView;
const replace = mock(() => undefined);
beforeAll(async () => {
  await dom.install();
  mock.module("next/navigation", () => ({
    useRouter: () => ({ replace }),
    useSearchParams: () => new URLSearchParams(window.location.search),
  }));
  ({ PnrView } = await import("./PnrView"));
});
afterAll(dom.close);
afterEach(() => {
  dom.reset();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/portal/flights");
});

const segment = (id, dateLabel, departTime, flightNumber, extra = {}) => ({
  airline: "Steppe Airways",
  arriveTime: "14:20",
  dateLabel,
  departTime,
  destination: "ALA",
  duration: "4h 35m",
  flightNumber,
  id,
  importKey: id,
  origin: "BOM",
  ...extra,
});
const GROUPS = [
  {
    clientName: "Dakshin Cement",
    id: "group-1",
    jobCode: "JC/1",
    name: "Mumbai group",
    route: "BOM-ALA",
    segments: [
      segment("late", "2099-01-24", "19:35", "ST 940"),
      segment("past", "2020-01-02", "09:45", "ST 111"),
    ],
  },
  {
    clientName: "Suvarna Cement",
    id: "group-2",
    jobCode: "JC/2",
    name: "Kolkata group",
    route: "CCU-ZRH",
    segments: [
      segment("early", "24/01/2099", "06:10", "GF 441", { transit: "2h DXB" }),
      segment("unread", "Day three", "", "GF 442"),
    ],
  },
];
const PNRS = [
  {
    airline: "Steppe Airways",
    fareType: "Group Fare",
    flightGroupId: "group-1",
    id: "pnr-1",
    issuedSeats: 4,
    jobCardId: "jc-1",
    jobCode: "JC/1",
    pnrCode: "5AU8ZQ",
    route: "BOM-ALA-BOM",
    status: "Partially Issued",
    totalSeats: 45,
  },
];

async function mountFlights({ moreToLoad, ...props } = {}) {
  const openModal = mock(() => undefined);
  const deleteItem = mock(async () => undefined);
  const removePnr = mock(async () => undefined);
  const view = await mountTicketing(
    <PnrView
      allPnrs={PNRS}
      deleteItem={deleteItem}
      deleteSelected={async () => true}
      has={(permission) => permission === P.MANAGE_TICKETING}
      itinerary={GROUPS}
      openModal={openModal}
      removeManyPnrs={async () => undefined}
      removePnr={removePnr}
      rows={PNRS}
      {...props}
    />,
    { moreToLoad }
  );
  const days = () => [...view.container.querySelectorAll("h3")].map((item) => item.textContent);
  const lines = () => [...view.container.querySelectorAll("li")].map((item) => item.textContent);
  return { ...view, days, deleteItem, lines, openModal, removePnr };
}

describe("Flight schedule", () => {
  test("Flights of all groups share one list by day and time", () => {
    const days = flightDays(flightLines(GROUPS, PNRS));
    expect(days.map((day) => [day.label, day.lines.map((line) => line.id)])).toEqual([
      ["2020-01-02", ["past"]],
      ["2099-01-24", ["early", "late"]],
      ["Day three", ["unread"]],
    ]);
  });

  test("The search reads the PNR too, and a PNR status leaves out groups without one", () => {
    const lines = flightLines(GROUPS, PNRS);
    const ids = (filters) => matchFlightLines(lines, filters).map((line) => line.id);
    expect(ids({ search: "5au8", status: "" })).toEqual(["late", "past"]);
    expect(ids({ search: "gf 441", status: "" })).toEqual(["early"]);
    expect(ids({ search: "", status: "Partially Issued" })).toEqual(["late", "past"]);
    expect(ids({ search: "", status: "Issued" })).toEqual([]);
  });

  test("Several PNRs on a group add up, and their state follows the seats", () => {
    const more = { ...PNRS[0], id: "pnr-2", issuedSeats: 5, status: "Issued", totalSeats: 5 };
    const [line] = flightLines(GROUPS, [PNRS[0], more]);
    expect(line.booking).toMatchObject({
      issuedSeats: 9,
      state: "Partially Issued",
      totalSeats: 50,
    });
  });

  test("A line keeps every imported fact, with its passengers and issue state", async () => {
    const view = await mountFlights();
    expect(view.days()).toEqual(["Sat 24/01/2099", "Day three"]);
    const [early, late] = view.lines();
    for (const fact of ["06:10", "14:20", "GF 441", "BOM to ALA", "4h 35m", "Transit 2h DXB"]) {
      expect(early).toContain(fact);
    }
    expect(early).toContain("No PNR");
    for (const fact of ["Mumbai group", "Dakshin Cement", "45", "Partially"]) {
      expect(late).toContain(fact);
    }
    for (const fact of ["JC/1", "BOM-ALA"]) {
      expect(late).not.toContain(fact);
    }
    await view.click("Show codes and routes");
    for (const fact of ["JC/1", "Dakshin Cement", "BOM-ALA"]) {
      expect(view.lines()[1]).toContain(fact);
    }
    await view.unmount();
  });

  test("Codes and routes stay shown next time, and the search finds a code while they are not", async () => {
    const view = await mountFlights({ filtersActive: true, search: "jc/2" });
    expect(view.lines()).toHaveLength(2);
    expect(view.lines()[0]).not.toContain("JC/2");
    await view.click("Show codes and routes");
    await view.unmount();
    const again = await mountFlights();
    expect(again.lines()[0]).toContain("JC/2 · Suvarna Cement · CCU-ZRH");
    await again.click("Hide codes and routes");
    expect(again.lines()[0]).not.toContain("JC/2");
    await again.unmount();
  });

  test("Earlier flights open on request, and a filter shows them at once", async () => {
    const view = await mountFlights();
    expect(view.container.textContent).not.toContain("ST 111");
    await view.click("Show 1 earlier flight");
    expect(view.days()[0]).toBe("Thu 02/01/2020");
    await view.unmount();
    const filtered = await mountFlights({ filtersActive: true, search: "ST 111" });
    expect(filtered.days()).toEqual(["Thu 02/01/2020"]);
    await filtered.unmount();
  });

  test("A schedule of part of the groups says so", async () => {
    const view = await mountFlights({ moreToLoad: true });
    expect(view.container.textContent).toContain("in the 2 groups loaded so far");
    expect(view.lines()[0]).toContain("PNR not loaded");
    await view.unmount();
  });
});

describe("PNRs", () => {
  test("The second view lists the PNRs with their actions", async () => {
    window.history.replaceState(null, "", "/portal/flights?tab=pnrs");
    const view = await mountFlights();
    expect(view.row(0)).toContain("4/45");
    await view.click("Edit 5AU8ZQ");
    expect(view.openModal).toHaveBeenCalledWith("pnr", {
      _linkedRecordId: "jc-1",
      _linkedRecordLabel: "JC/1",
      airline: "Steppe Airways",
      entityId: "pnr-1",
      fareType: "Group Fare",
      flightGroupId: "group-1",
      jobCardId: "jc-1",
      pnrCode: "5AU8ZQ",
      route: "BOM-ALA-BOM",
      totalSeats: "45",
    });
    await view.openMenu("More actions for 5AU8ZQ");
    await view.click("Delete 5AU8ZQ");
    expect(view.deleteItem).toHaveBeenCalledWith("5AU8ZQ", view.removePnr, { pnrId: "pnr-1" });
    await view.unmount();
    const viewer = await mountFlights({ has: () => false });
    expect(viewer.headers()).not.toContain("Action");
    expect(viewer.container.querySelector('input[type="checkbox"]')).toBeNull();
    await viewer.unmount();
  });

  test("Changing the view keeps the page filters in the address", async () => {
    window.history.replaceState(null, "", "/portal/flights?q=BOM");
    const view = await mountFlights();
    await view.click("PNRs");
    expect(replace).toHaveBeenCalledWith("/portal/flights?q=BOM&tab=pnrs", { scroll: false });
    await view.unmount();
  });
});
