import { describe, expect, test } from "bun:test";
import {
  applyJobCardLink,
  applyQueryLink,
  applyStaffLink,
  linkedPnrOptions,
  linkedTravellerOptions,
  reconcileLinkedSelections,
  reconcileTravelBatchSelection,
  travelBatchSelectOptions,
} from "./entityModalLinks";

describe("EntityModalLinks", () => {
  test("Treats route-scoped collections as empty while they load", () => {
    expect(linkedTravellerOptions(undefined, "")).toEqual([
      { label: "Select job card first…", value: "" },
    ]);
    expect(linkedPnrOptions(undefined, "")).toEqual([
      { label: "Select job card first…", value: "" },
    ]);
  });

  test("Autofills proposal costs from linked query costing", () => {
    expect(
      applyQueryLink(
        {},
        {
          clientName: "Acme",
          contractingAirlinesCost: 500,
          contractingLandCost: 1000,
          contractingVisaCost: 125,
          id: "query_1",
          paxCount: 12,
        }
      )
    ).toMatchObject({
      airfarePerPax: "500",
      clientName: "Acme",
      landCostPerPax: "1000",
      paxCount: "12",
      queryId: "query_1",
      visaCostPerPax: "125",
    });
  });

  test("Autofills immutable Confirmed Offer values for Job Card creation", () => {
    expect(
      applyQueryLink(
        {},
        {
          confirmedOffer: {
            airfarePerPax: 20_000,
            confirmedPax: 18,
            destination: "Baku",
            landCostPerPax: 45_000,
            profitPerPax: 12_000,
            sellingPricePerPax: 80_000,
            travelEndDate: "2026-10-08",
            travelStartDate: "2026-10-02",
            visaCostPerPax: 3000,
          },
          id: "query_1",
          paxCount: 12,
        }
      )
    ).toMatchObject({
      airfarePerPax: "20000",
      confirmedPax: "18",
      destination: "Baku",
      landCostPerPax: "45000",
      profitPerPax: "12000",
      sellingPricePerPax: "80000",
      travelEndDate: "2026-10-08",
      travelStartDate: "2026-10-02",
      visaCostPerPax: "3000",
    });
  });

  test("Autofills travel batch operational fields from linked job card", () => {
    expect(
      applyJobCardLink(
        {},
        {
          confirmedPax: 10,
          contractingOwnerId: "staff_1",
          contractingOwnerName: "Contracting",
          destination: "Dubai",
          id: "job_1",
          operationsOwnerId: "staff_2",
          operationsOwnerName: "Operations",
          roomCount: 5,
          status: "In Operations",
          ticketingOwnerId: "staff_3",
          ticketingOwnerName: "Ticketing",
          tourManagerName: "TM",
          travelEndDate: "2026-08-08",
          travelStartDate: "2026-08-01",
        },
        "travelBatch"
      )
    ).toMatchObject({
      confirmedPax: "10",
      contractingOwnerId: "staff_1",
      contractingOwnerName: "Contracting",
      destination: "Dubai",
      jobCardId: "job_1",
      operationsOwnerId: "staff_2",
      operationsOwnerName: "Operations",
      roomCount: "5",
      status: "In Operations",
      ticketingOwnerId: "staff_3",
      ticketingOwnerName: "Ticketing",
      tourManagerName: "TM",
      travelEndDate: "2026-08-08",
      travelStartDate: "2026-08-01",
    });
  });

  test("Keeps tour manager staff id and contact fields together", () => {
    expect(
      applyStaffLink(
        "staff_1",
        { email: "nisha@example.com", mobile: "9999999999", name: "Nisha Shah" },
        "tourManager"
      )
    ).toEqual({
      paidBy: "9999999999",
      staffEmail: "nisha@example.com",
      staffId: "staff_1",
      tourManagerName: "Nisha Shah",
    });
  });

  test("Changing the Job Card leaves the Travel Batch; nothing else does", () => {
    const form = { jobCardId: "job_1", travelBatchId: "batch_1" };
    expect(reconcileTravelBatchSelection(form, { ...form, jobCardId: "job_2" })).toEqual({
      travelBatchId: "",
    });
    expect(reconcileTravelBatchSelection(form, { ...form, notes: "Aisle" })).toEqual({});
    expect(
      reconcileTravelBatchSelection(form, { jobCardId: "job_2", travelBatchId: "batch_2" })
    ).toEqual({});
  });

  test("A traveller or PNR missing from its list stays linked until the Job Card changes", () => {
    const form = { jobCardId: "job_1", pnrId: "pnr_9", travellerId: "traveller_9" };
    const lists = {
      pnrs: [{ id: "pnr_1", jobCardId: "job_1" }],
      travellers: [{ id: "traveller_9", jobCardId: "job_2" }],
    };
    expect(reconcileLinkedSelections(form, form, { pnrs: [], travellers: [] })).toEqual({});
    expect(reconcileLinkedSelections(form, form, lists)).toEqual({});
    // The traveller is known to be on the new Job Card, so only the PNR is left behind.
    expect(reconcileLinkedSelections(form, { ...form, jobCardId: "job_2" }, lists)).toEqual({
      pnrId: "",
    });
  });

  test("Series options name a saved series that is loading or on a later page", () => {
    const batches = [{ batchCode: "B01", batchReference: "JC-0001 / B01", id: "batch_1" }];
    const form = { jobCardId: "job_1", travelBatchId: "" };
    const unbatched = { label: "Unbatched", value: "" };
    const first = { label: "JC-0001 / B01", value: "batch_1" };
    expect(travelBatchSelectOptions(batches, form)).toEqual([unbatched, first]);
    expect(travelBatchSelectOptions([], form, { loading: true })).toEqual([
      unbatched,
      { disabled: true, label: "Loading series…", value: "loading" },
    ]);
    const saved = {
      ...form,
      _savedTravelBatch: { id: "batch_9", label: "JC-0001 / B09" },
      travelBatchId: "batch_9",
    };
    expect(travelBatchSelectOptions(batches, saved)).toEqual([
      unbatched,
      first,
      { disabled: true, label: "JC-0001 / B09", value: "batch_9" },
    ]);
    expect(
      travelBatchSelectOptions([], { ...saved, _savedTravelBatch: undefined }, { loading: true })
    ).toEqual([unbatched, { disabled: true, label: "Loading series…", value: "batch_9" }]);
  });
});
