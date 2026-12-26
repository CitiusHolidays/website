import { expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";
import AccountsJobCardsLoading from "@/app/portal/accounts/job-cards/loading";
import ContractingLoading from "@/app/portal/contracting/loading";
import DestinationPagesLoading from "@/app/portal/destination-pages/(list)/loading";
import EmployeesOnLeaveLoading from "@/app/portal/employees-on-leave/loading";
import ExternalTourManagersLoading from "@/app/portal/external-tour-managers/loading";
import FlightsLoading from "@/app/portal/flights/loading";
import HotelsLoading from "@/app/portal/hotels/loading";
import InboundLeadsLoading from "@/app/portal/inbound-leads/loading";
import JobCardsLoading from "@/app/portal/job-cards/(list)/loading";
import PassportLoading from "@/app/portal/passport/loading";
import ProposalsLoading from "@/app/portal/proposals/loading";
import ReportsLoading from "@/app/portal/reports/loading";
import SeatAllocationLoading from "@/app/portal/seat-allocation/loading";
import TeamLoading from "@/app/portal/team/loading";
import TicketDashboardLoading from "@/app/portal/ticketing/loading";
import TicketsLoading from "@/app/portal/tickets/loading";
import TourManagersLoading from "@/app/portal/tour-managers/loading";
import TravelScheduleLoading from "@/app/portal/travel-schedule/loading";
import TravellersLoading from "@/app/portal/travellers/loading";
import VisaLoading from "@/app/portal/visa/loading";

const LIST_ROUTES = [
  [ContractingLoading, "Contracting Dashboard", 9],
  [ProposalsLoading, "Proposals", 7],
  [JobCardsLoading, "Job Cards", 9],
  [VisaLoading, "Visa Tracking", 8],
  [PassportLoading, "Passport Documents", 7],
  [TravellersLoading, "Traveller Master Sheet", 9],
  [TourManagersLoading, "Tour Managers", 8],
  [SeatAllocationLoading, "Seat Allocation", 7],
  [TicketsLoading, "All Tickets", 8],
  [TeamLoading, "Team Directory", 7],
  [InboundLeadsLoading, "Inbound Leads", 4],
  [DestinationPagesLoading, "Destination pages", 6],
  [ExternalTourManagersLoading, "External tour managers", 4],
  [TravelScheduleLoading, "Travel schedule", 5],
  [AccountsJobCardsLoading, "Accounts / Job Card Creation", 8],
];

const render = (element) => new JSDOM(renderToStaticMarkup(element)).window.document;

test.each(LIST_ROUTES)(
  "%p holds the place of its own list while the route loads",
  (Loading, title, columns) => {
    const page = render(<Loading />);
    expect(page.querySelector('[role="status"]').textContent).toBe(`Loading ${title}`);
    const [header, ...rows] = page.querySelectorAll("[data-skeleton-row]");
    expect(header.children).toHaveLength(columns);
    expect(rows).toHaveLength(25);
    // A full-width table: no detail pane is promised beside it.
    expect(page.querySelector(".border-l")).toBeNull();
  }
);

const OWN_PAGES = [
  [EmployeesOnLeaveLoading, "Leave", [26]],
  [TicketDashboardLoading, "Ticket Dashboard", [9]],
  [HotelsLoading, "Hotel / Rooming List", [5]],
  [FlightsLoading, "Flights & PNR", [13]],
  [ReportsLoading, "Reports", [9, 5]],
];

test.each(OWN_PAGES)("%p waits in its own shape, and is spoken of once", (Loading, title, rows) => {
  const page = render(<Loading />);
  expect(page.querySelector("section").getAttribute("aria-label")).toBe(`Loading ${title}`);
  // The page's one announcer speaks, so the drawing has no status of its own and takes no focus.
  expect(page.querySelector('[role="status"]')).toBeNull();
  expect(page.querySelector("[inert] .portal-list-head")).not.toBeNull();
  expect(page.querySelectorAll("a:not([inert] a)")).toHaveLength(0);
  const tables = [...page.querySelectorAll('[role="progressbar"]')];
  expect(tables.map((table) => table.querySelectorAll("[data-skeleton-row]").length)).toEqual(rows);
});
