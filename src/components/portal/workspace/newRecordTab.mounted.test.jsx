import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { act } from "react";
import { getPermissionsForRoles } from "@/lib/portal/permissions";
import { installPortalDom } from "./officeCheckIn/officeCheckInTestHarness";

const dom = installPortalDom("https://citius.test/portal/flights");
const noop = () => undefined;
const JOB = { clientName: "Alpha", id: "job-one", jobCode: "JC-001" };
let model;
let save;

beforeAll(() => {
  mock.module("next/navigation", () => ({
    usePathname: () => window.location.pathname,
    useRouter: () => ({ prefetch: noop, push: noop, replace: noop }),
  }));
  mock.module("convex/react", () => ({
    useAction: () => async () => undefined,
    useConvex: () => undefined,
    useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
    useMutation: () => () => save(),
    usePaginatedQuery: () => ({ loadMore: noop, results: [], status: "Exhausted" }),
    useQuery: () => undefined,
  }));
});
afterAll(() => {
  mock.restore();
  dom.window.close();
});

const PNR = { jobCardId: JOB.id, pnrCode: "ZZTEST" };
const HOTEL = { hotelName: "Grand", jobCardId: JOB.id };

/** Saves the form on the page at `address` and returns the address the person is left on. */
async function addressAfterSave({
  address,
  form,
  modal,
  save: result = async () => "saved",
  view,
}) {
  const { createRoot } = await import("react-dom/client");
  const { PortalAccessProvider } = await import("../PortalAccessContext");
  const { PortalConfirmProvider } = await import("../PortalConfirmDialog");
  const { PortalToastProvider } = await import("../PortalToast");
  const { usePortalWorkspaceState } = await import("../usePortalWorkspaceState");
  save = result;
  window.history.replaceState(null, "", address);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  function Workspace() {
    model = usePortalWorkspaceState(view, new URLSearchParams(window.location.search));
    return null;
  }
  const access = {
    allowed: true,
    permissions: getPermissionsForRoles(["Admin"]),
    roles: ["Admin"],
  };
  await act(async () =>
    root.render(
      <PortalAccessProvider access={access}>
        <PortalToastProvider>
          <PortalConfirmProvider>
            <Workspace />
          </PortalConfirmProvider>
        </PortalToastProvider>
      </PortalAccessProvider>
    )
  );
  await act(async () => model.chrome.header.openModal(modal, form));
  await act(async () => model.modal.submit({ preventDefault: noop }));
  const { pathname, search } = window.location;
  await act(async () => root.unmount());
  container.remove();
  return `${pathname}${search}`;
}

test("A new PNR or hotel leaves the person on the tab that lists it, with their filters", async () => {
  const flights = { modal: "pnr", view: "flights" };
  const hotels = { modal: "hotel", view: "hotels" };
  expect(await addressAfterSave({ ...flights, address: "/portal/flights", form: PNR })).toBe(
    "/portal/flights?tab=pnrs"
  );
  expect(
    await addressAfterSave({
      ...hotels,
      address: "/portal/hotels?jc=job-one&tab=rooming",
      form: HOTEL,
    })
  ).toBe("/portal/hotels?jc=job-one&tab=hotels");
});

test("Every other save leaves the person where they are", async () => {
  const flights = { address: "/portal/flights?tab=schedule", modal: "pnr", view: "flights" };
  const edited = { ...PNR, entityId: "pnr-one" };
  expect(await addressAfterSave({ ...flights, form: edited })).toBe("/portal/flights?tab=schedule");
  const refuse = () => Promise.reject(new Error("Refused"));
  expect(await addressAfterSave({ ...flights, form: PNR, save: refuse })).toBe(
    "/portal/flights?tab=schedule"
  );
  const elsewhere = { address: "/portal/tickets", form: PNR, modal: "pnr", view: "tickets" };
  expect(await addressAfterSave(elsewhere)).toBe("/portal/tickets");
});
