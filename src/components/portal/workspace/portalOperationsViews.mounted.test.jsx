import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { PortalConfirmProvider } from "@/components/portal/PortalConfirmDialog";
import { PortalFilterActionsProvider } from "@/components/portal/PortalFilterActions";
import { PortalToastProvider } from "@/components/portal/PortalToast";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { AccountsJobCardView } from "./accounts/AccountsJobCardView";
import { RoomCountView } from "./operations/RoomCountView";
import { RoomingListView } from "./operations/RoomingListView";
import { TourManagersView } from "./operations/TourManagersView";
import { TravellersView } from "./operations/TravellersView";
import { VisaTrackingView } from "./operations/VisaTrackingView";

const noop = () => undefined;
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/portal/job-cards",
});

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Element = dom.window.Element;
  globalThis.Node = dom.window.Node;
  globalThis.Event = dom.window.Event;
  globalThis.MouseEvent = dom.window.MouseEvent;
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
});

afterAll(() => dom.window.close());

async function mount(element) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <PortalToastProvider>
        <PortalConfirmProvider>{element}</PortalConfirmProvider>
      </PortalToastProvider>
    )
  );
  return {
    container,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

const noopMutation = async () => undefined;
const noopDelete = async () => undefined;
const noopBulkDelete = async () => true;
const noopHas = () => false;
const manageTravellers = (permission) => permission === P.MANAGE_TRAVELLERS;
const manageTourManagers = (permission) => permission === P.MANAGE_TOUR_MANAGERS;
const manageVisa = (permission) => permission === P.MANAGE_VISA;
const uploadUrl = async () => "https://example.com/upload";

describe("Mounted portal operations views", () => {
  test("Job Cards preserves job code identity and status presentation", async () => {
    mock.module("convex/react", () => ({
      useAction: () => noopMutation,
      useMutation: () => noopMutation,
      usePaginatedQuery: () => ({ results: [], status: "LoadingFirstPage" }),
      useQuery: () => undefined,
      useQuery_experimental: () => ({ status: "pending" }),
    }));
    const { JobCardsView } = await import("./operations/JobCardsView");
    const view = await mount(
      <JobCardsView
        access={{ roles: ["Operations"] }}
        deleteItem={noopDelete}
        openModal={noop}
        removeJobCard={noopMutation}
        rows={[
          {
            clientName: "Acme Group",
            id: "jc-1",
            jobCode: "JC-0001-NS",
            status: "Active",
          },
        ]}
        updateJobStatus={noopMutation}
      />
    );

    expect(view.container.textContent).toContain("JC-0001-NS");
    expect(view.container.textContent).toContain("Acme Group");
    expect(view.container.textContent).toContain("Active");

    await view.unmount();
    mock.restore();
  });

  test("Job Cards shows durable deletion progress for running, complete, and failed operations", async () => {
    const { JobCardsView } = await import("./operations/JobCardsView");
    const view = await mount(
      <JobCardsView
        access={{ roles: ["Operations"] }}
        deleteItem={noopDelete}
        has={noopHas}
        jobCardDeletionOperations={[
          {
            deletedCount: 18,
            id: "op-running",
            jobCardId: "jc-1",
            jobCode: "JC-0001-NS",
            lastProgressAt: 1,
            stage: "travellers",
            stageCounts: [{ count: 18, stage: "travellers" }],
            stalled: false,
            startedAt: 1,
            status: "running",
          },
          {
            completedAt: 2,
            deletedCount: 42,
            id: "op-complete",
            jobCardId: "jc-2",
            jobCode: "JC-0002-AB",
            lastProgressAt: 2,
            stage: "complete",
            stageCounts: [],
            stalled: false,
            startedAt: 1,
            status: "complete",
          },
          {
            deletedCount: 7,
            failedAt: 3,
            failureSummary: "Cleanup worker failed",
            id: "op-failed",
            jobCardId: "jc-3",
            jobCode: "JC-0003-CD",
            lastProgressAt: 3,
            stage: "tickets",
            stageCounts: [],
            stalled: false,
            startedAt: 1,
            status: "failed",
          },
          {
            deletedCount: 1,
            id: "op-hidden",
            jobCardId: "jc-4",
            jobCode: "JC-0004-EF",
            lastProgressAt: 4,
            stage: "hotels",
            stageCounts: [],
            stalled: false,
            startedAt: 1,
            status: "running",
          },
        ]}
        openModal={noop}
        removeJobCard={noopMutation}
        rows={[]}
        updateJobStatus={noopMutation}
      />
    );

    expect(view.container.textContent).toContain("continues safely in the background");
    expect(view.container.textContent).toContain("Currently cleaning travellers");
    expect(view.container.textContent).toContain("18 records removed");
    expect(view.container.textContent).toContain("Cleanup for JC-0002-AB finished");
    expect(view.container.textContent).toContain("Cleanup for JC-0003-CD stopped");
    expect(view.container.textContent).toContain("Cleanup worker failed");
    expect(view.container.textContent).toContain("Contact an admin");
    expect(view.container.textContent).not.toContain("JC-0004-EF");

    await view.unmount();
  });

  test("Traveller Master preserves gender, room type, and passport expiry warnings", async () => {
    const view = await mount(
      <TravellersView
        countRows={[
          {
            fullName: "Asha Patel",
            gender: "Female",
            id: "trav-1",
            jobCode: "JC-0001-NS",
            roomType: "Twin",
          },
        ]}
        deleteItem={noopDelete}
        deleteSelected={noopBulkDelete}
        has={noopHas}
        jobCardFilter=""
        jobCards={[{ id: "jc-1", jobCode: "JC-0001-NS" }]}
        openModal={noop}
        removeManyTravellers={noopMutation}
        removeTraveller={noopMutation}
        rows={[
          {
            fullName: "Asha Patel",
            gender: "Female",
            id: "trav-1",
            jobCode: "JC-0001-NS",
            passportExpiryDate: "2026-01-01",
            roomType: "Twin",
            travelStartDate: "2026-08-01",
            visaStatus: "Pending",
          },
        ]}
        setJobCardFilter={noop}
      />
    );

    expect(view.container.textContent).toContain("Asha Patel");
    expect(view.container.textContent).toContain("Female1");
    expect(view.container.textContent).toContain("Twin");
    // Expiry waits behind Columns; one that stops the trip is marked beside the name.
    expect(
      view.container.querySelector('tbody [aria-label^="Needs attention: Expired"]')
    ).not.toBeNull();

    await view.unmount();
  });

  test("Visa tracking preserves travel batch labels", async () => {
    // The series is behind Columns, so this person has turned it on.
    window.localStorage.setItem("portal-columns:visa", '{"travel-batch":true}');
    const view = await mount(
      <VisaTrackingView
        deleteItem={noopDelete}
        deleteSelected={noopBulkDelete}
        has={noopHas}
        openModal={noop}
        removeManyVisas={noopMutation}
        removeVisa={noopMutation}
        rows={[
          {
            id: "visa-1",
            jobCode: "JC-0001-NS",
            status: "Pending",
            travelBatchReference: "Batch A",
            travellerName: "Asha Patel",
          },
        ]}
      />
    );

    expect(view.container.textContent).toContain("Batch A");
    expect(view.container.textContent).toContain("Asha Patel");

    await view.unmount();
    window.localStorage.clear();
  });

  test("Rooming list preserves portal room type labels", async () => {
    const view = await mount(
      <RoomingListView
        deleteItem={noopDelete}
        deleteSelected={noopBulkDelete}
        has={manageTravellers}
        removeManyTravellers={noopMutation}
        removeTraveller={noopMutation}
        rows={[
          {
            foodPreference: "Veg",
            fullName: "Asha Patel",
            hotelAllocation: "Tower A",
            id: "trav-1",
            jobCode: "JC-0001-NS",
            roomType: "Double",
          },
        ]}
      />
    );

    expect(view.container.textContent).toContain("Double");
    expect(view.container.textContent).not.toContain("DBL");

    await view.unmount();
  });

  test("Room Count totals rooms by type and explains a partial Job Card breakdown", async () => {
    const loadMore = mock(noop);
    const summary = {
      breakdownComplete: false,
      complete: true,
      jobBreakdown: [
        {
          assignments: 3,
          clientName: "Acme",
          id: "job-1",
          jobCode: "JC-0001-NS",
          roomTypes: [
            { assignments: 2, roomType: "Twin" },
            { assignments: 1, roomType: "Single" },
          ],
        },
      ],
      roomTypes: [
        { assignments: 2, roomType: "Twin" },
        { assignments: 1, roomType: "Single" },
      ],
      scope: "all-visible",
      totalAssignments: 3,
    };
    const jobCards = [{ clientName: "Acme", id: "job-1", jobCode: "JC-0001-NS" }];
    const view = await mount(
      <RoomCountView
        jobCardFilter=""
        jobCards={jobCards}
        pagination={{ canLoadMore: true, isLoadingMore: false, loadMore }}
        setJobCardFilter={noop}
        summary={summary}
      />
    );

    const text = view.container.textContent;
    expect(text).toContain("Rooming rows3");
    expect(text).toContain("Est. rooms2");
    expect(text).not.toContain("Room Count aggregates are preparing");
    expect(text).toContain("of all records available to your role");
    expect(text).toContain("The breakdown covers only the Job Cards loaded so far");
    expect(text).toContain("Job Card Breakdown");
    expect(text).toContain("Twin: 2, Single: 1");
    const loadMoreButton = [...view.container.querySelectorAll("button")].find(
      (node) => node.textContent === "Load more Job Cards"
    );
    await act(async () => loadMoreButton.click());
    expect(loadMore).toHaveBeenCalledTimes(1);
    await view.unmount();

    const filtered = await mount(
      <RoomCountView
        jobCardFilter="job-1"
        jobCards={jobCards}
        setJobCardFilter={noop}
        summary={{ ...summary, complete: false }}
      />
    );
    const filteredText = filtered.container.textContent;
    expect(filteredText).toContain("Showing room count for JC-0001-NS · Acme");
    expect(filteredText).toContain("Room Count aggregates are preparing");
    expect(filteredText).not.toContain("Job Card Breakdown");
    expect(filteredText).not.toContain("Load more Job Cards");
    await filtered.unmount();
  });

  test("Accounts never offers a Job Card for an order that already has one", async () => {
    const order = { clientName: "Acme", paxCount: 10, salesStatus: "Order Confirmed" };
    const view = await mount(
      <AccountsJobCardView
        access={{ roles: ["Accounts"] }}
        creators={[]}
        jobCards={[]}
        openModal={noop}
        rows={[
          { ...order, id: "q-linked", jobCardCode: "JC-0009-NS", jobCardId: "jc-9" },
          { ...order, id: "q-waiting", jobCardCode: null, jobCardId: null },
        ]}
        setJobCardCreatorAccess={noopMutation}
      />
    );

    const offered = [...view.container.querySelectorAll("tr")].filter((row) =>
      row.textContent.includes("Open JC")
    );
    expect(offered).toHaveLength(1);
    expect(view.container.textContent).toContain("Linked to JC-0009-NS");
    await view.unmount();
  });

  test("Tour Managers preserves calling board travel batch and status actions", async () => {
    const view = await mount(
      <TourManagersView
        assignments={[{ jobCardId: "jc-1", name: "Ravi Tour", travelBatchId: "batch-1" }]}
        callingBoard={{
          complete: true,
          everyTourManagerCounted: true,
          rows: [
            {
              callingStatus: "Awaiting",
              fullName: "Asha Patel",
              id: "trav-1",
              jobCardId: "jc-1",
              jobCode: "JC-0001-NS",
              travelBatchReference: "Batch A",
            },
          ],
          totals: { docsPending: 1, onboarded: 0, total: 1 },
        }}
        canAssign
        deleteItem={noopDelete}
        deleteSelected={noopBulkDelete}
        has={manageTourManagers}
        openModal={noop}
        removeManyTourManagers={noopMutation}
        removeTourManager={noopMutation}
        rows={[
          {
            id: "tm-1",
            jobCode: "JC-0001-NS",
            name: "Ravi Tour",
            status: "Assigned",
          },
        ]}
        updateCallingStatus={noopMutation}
      />
    );

    expect(view.container.textContent).toContain("Calling status board");
    expect(view.container.textContent).toContain("Batch A");
    expect(view.container.textContent).toContain("Awaiting");
    expect(
      [...view.container.querySelectorAll("button")].some((button) => button.textContent === "Done")
    ).toBe(true);

    await view.unmount();
  });

  test("Tour Managers says its search and dates cover only what has loaded", async () => {
    const LIMIT = "Search and dates cover only the Tour Managers loaded so far.";
    const page = (moreToLoad, loadedRowsFiltered) => (
      <PortalFilterActionsProvider clearAllFilters={noop} moreToLoad={moreToLoad}>
        <TourManagersView
          assignments={[]}
          callingBoard={undefined}
          canAssign={false}
          deleteItem={noopDelete}
          deleteSelected={noopBulkDelete}
          filtersActive={loadedRowsFiltered}
          has={manageTourManagers}
          loadedRowsFiltered={loadedRowsFiltered}
          openModal={noop}
          removeManyTourManagers={noopMutation}
          removeTourManager={noopMutation}
          rows={[]}
          updateCallingStatus={noopMutation}
        />
      </PortalFilterActionsProvider>
    );
    const textOf = async (element) => {
      const view = await mount(element);
      const { textContent } = view.container;
      await view.unmount();
      return textContent;
    };
    expect(await textOf(page(true, true))).toContain(LIMIT);
    expect(await textOf(page(true, false))).not.toContain(LIMIT);
    expect(await textOf(page(false, true))).not.toContain(LIMIT);
  });

  test("The calling board waits until the Tour Managers above it are here", async () => {
    const view = await mount(
      <TourManagersView
        assignments={[]}
        callingBoard={undefined}
        canAssign
        deleteItem={noopDelete}
        deleteSelected={noopBulkDelete}
        has={manageTourManagers}
        openModal={noop}
        removeManyTourManagers={noopMutation}
        removeTourManager={noopMutation}
        rows={undefined}
        updateCallingStatus={noopMutation}
      />
    );
    expect(view.container.querySelector("[data-skeleton-row]")).not.toBeNull();
    expect(view.container.textContent).not.toContain("Calling status board");
    // The amount's place is held too, so the list does not move when it arrives.
    expect(view.container.textContent).toContain("Tour Managers: —");
    await view.unmount();
  });

  test("Passport documents preserves scan status and upload action", async () => {
    const { PassportDocumentsView } = await import("./operations/PassportDocumentsView");
    const view = await mount(
      <PassportDocumentsView
        canViewPassportScans
        deleteItem={noopDelete}
        deleteSelected={noopBulkDelete}
        encryptAndStorePassport={noopMutation}
        generateUploadUrl={uploadUrl}
        getPassportDocument={noopMutation}
        has={manageVisa}
        removeManyTravellers={noopMutation}
        removePassport={noopMutation}
        removeTraveller={noopMutation}
        travellers={[
          {
            fullName: "Asha Patel",
            hasPassportScan: false,
            id: "trav-1",
            jobCode: "JC-0001-NS",
            passportStatus: "Pending",
          },
        ]}
      />
    );

    expect(view.container.textContent).toContain("Passport Scan Status");
    // It waits for the traveller. Amber is for staff to act on.
    const pending = [...view.container.querySelectorAll('[data-slot="portal-badge"]')].find(
      (badge) => badge.textContent === "Pending"
    );
    expect(pending.className).toContain("bg-brand-light");
    expect(view.container.textContent).toContain("Pending");
    expect(
      [...view.container.querySelectorAll("button")].some((button) =>
        button.textContent?.includes("Upload")
      )
    ).toBe(true);

    await view.unmount();
  });

  test("Passport documents offer the Google Drive name scan only to staff allowed to run it", async () => {
    const { PassportDocumentsView } = await import("./operations/PassportDocumentsView");
    const props = {
      canViewPassportScans: true,
      deleteItem: noopDelete,
      deleteSelected: noopBulkDelete,
      encryptAndStorePassport: noopMutation,
      generateUploadUrl: uploadUrl,
      getPassportDocument: noopMutation,
      has: manageVisa,
      removeManyTravellers: noopMutation,
      removePassport: noopMutation,
      removeTraveller: noopMutation,
      travellers: [
        {
          fullName: "Asha Patel",
          hasPassportScan: false,
          id: "trav-1",
          jobCardId: "jc-1",
          jobCode: "JC-0001-NS",
          passportStatus: "Pending",
        },
      ],
    };
    const hasScanButton = (container) =>
      [...container.querySelectorAll("button")].some((button) =>
        button.textContent?.includes("Read passports from Google Drive")
      );

    const allowed = await mount(<PassportDocumentsView {...props} canScanPassportNames />);
    expect(hasScanButton(allowed.container)).toBe(true);
    await allowed.unmount();

    const refused = await mount(<PassportDocumentsView {...props} />);
    expect(hasScanButton(refused.container)).toBe(false);
    await refused.unmount();
  });

  test("Passport documents send Tour Manager-only users to the tour manager app for scans", async () => {
    const { PassportDocumentsView } = await import("./operations/PassportDocumentsView");
    const view = await mount(
      <PassportDocumentsView
        canViewPassportScans={false}
        deleteItem={noopDelete}
        deleteSelected={noopBulkDelete}
        encryptAndStorePassport={noopMutation}
        generateUploadUrl={uploadUrl}
        getPassportDocument={noopMutation}
        has={noopHas}
        removeManyTravellers={noopMutation}
        removePassport={noopMutation}
        removeTraveller={noopMutation}
        travellers={[
          {
            fullName: "Asha Patel",
            hasPassportScan: true,
            id: "trav-1",
            jobCode: "JC-0001-NS",
            passportStatus: "Received",
          },
        ]}
      />
    );

    expect(view.container.textContent).toContain("Opens in the tour manager app during the trip");
    expect(
      [...view.container.querySelectorAll("button")].some((button) =>
        button.textContent?.includes("Decrypt")
      )
    ).toBe(false);

    await view.unmount();
  });

  test("Hotel rooming tabs honor URL tab state", async () => {
    const replaceMock = mock(() => undefined);
    const searchParams = new URLSearchParams("tab=rooming");

    mock.module("next/navigation", () => ({
      useRouter: () => ({ replace: replaceMock }),
      useSearchParams: () => searchParams,
    }));

    const { HotelRoomingView } = await import("./operations/HotelRoomingView");
    const view = await mount(
      <HotelRoomingView
        deleteItem={noopDelete}
        deleteSelected={noopBulkDelete}
        has={noopHas}
        hotels={[]}
        jobCardFilter=""
        jobCards={[]}
        openModal={noop}
        removeHotel={noopMutation}
        removeManyHotels={noopMutation}
        removeManyTravellers={noopMutation}
        removeTraveller={noopMutation}
        roomingRows={[
          {
            fullName: "Asha Patel",
            id: "trav-1",
            jobCode: "JC-0001-NS",
            roomType: "Single",
          },
        ]}
        setJobCardFilter={noop}
      />
    );

    expect(
      view.container.querySelector('[data-tab-id="rooming"]').getAttribute("aria-selected")
    ).toBe("true");
    expect(view.container.textContent).toContain("Single");

    const hotelsTab = [...view.container.querySelectorAll("button")].find(
      (button) => button.textContent === "Hotels"
    );
    expect(hotelsTab).toBeDefined();
    window.history.replaceState(null, "", `${window.location.pathname}?q=Asha&tab=rooming`);
    await act(async () => hotelsTab?.click());
    expect(replaceMock.mock.calls.at(-1)?.[0]).toBe(
      `${window.location.pathname}?q=Asha&tab=hotels`
    );
    window.history.replaceState(null, "", window.location.pathname);

    await view.unmount();
    mock.restore();
  });
});
