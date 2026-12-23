import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { createTicketingDom, mountTicketing } from "./ticketingTestDom";

const dom = createTicketingDom("/portal/seat-allocation");
let SeatView;
beforeAll(async () => {
  await dom.install();
  ({ SeatView } = await import("./SeatView"));
});
afterAll(dom.close);
afterEach(dom.reset);

const SEAT = {
  id: "seat-1",
  jobCardId: "jc-1",
  jobCode: "JC/1",
  notes: "Near the exit",
  seatNumber: "14C",
  status: "Held",
};

test("A seat keeps its facts, Edit and Delete, and a viewer gets neither action", async () => {
  const openModal = mock(() => undefined);
  const deleteItem = mock(async () => undefined);
  const removeSeatAllocation = mock(async () => undefined);
  const element = (canManage) => (
    <SeatView
      deleteItem={deleteItem}
      deleteSelected={async () => true}
      has={(permission) => canManage && permission === P.MANAGE_TICKETING}
      openModal={openModal}
      removeManySeatAllocations={async () => undefined}
      removeSeatAllocation={removeSeatAllocation}
      rows={[SEAT]}
    />
  );
  const view = await mountTicketing(element(true));
  for (const fact of ["14C", "Unassigned", "JC/1", "Held", "Near the exit"]) {
    expect(view.row(0)).toContain(fact);
  }
  await view.click("Edit seat 14C");
  expect(openModal).toHaveBeenCalledWith("seat", {
    _linkedRecordId: "jc-1",
    _linkedRecordLabel: "JC/1",
    _savedTraveller: { id: "", label: "" },
    entityId: "seat-1",
    jobCardId: "jc-1",
    notes: "Near the exit",
    pnrId: "",
    seatNumber: "14C",
    seatStatus: "Held",
    travellerId: "",
  });
  await view.openMenu("More actions for seat 14C");
  await view.click("Delete seat 14C");
  expect(deleteItem).toHaveBeenCalledWith("seat 14C", removeSeatAllocation, {
    seatAllocationId: "seat-1",
  });
  await view.render(element(false));
  expect(view.headers()).toEqual(["Seat", "Traveller", "Job Card", "Status", "Notes"]);
  await view.unmount();
});
