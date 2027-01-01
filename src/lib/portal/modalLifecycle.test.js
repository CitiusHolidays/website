import { describe, expect, test } from "bun:test";
import {
  createFocusedEditModalForm,
  createInitialModalForm,
  jobCardProposalLinkPatch,
} from "./modalLifecycle";

const initialForm = {
  budgetAmount: "",
  clientName: "",
  confirmedPax: "1",
  destination: "",
  jobCardId: "",
  paxCount: "1",
  pnrId: "",
  proposalId: "",
  queryId: "",
  queryIds: [],
  queryType: "MICE",
  travelEndDate: "",
  travellerId: "",
  travelStartDate: "",
};

describe("CreateInitialModalForm", () => {
  const jobs = [
    { destination: "Kyoto", id: "job-a", jobCode: "JC-A", travelStartDate: "2026-11-03" },
    { destination: "Jaipur", id: "job-b", jobCode: "JC-B", travelStartDate: "2026-12-05" },
  ];

  test("Prefills new operational work from an explicit available Job Card filter", () => {
    for (const type of ["traveller", "pnr", "ticket", "seat", "invoice", "expense"]) {
      const form = createInitialModalForm({
        initial: { expenseType: "jobCard" },
        initialForm,
        jobCardFilter: "job-b",
        jobCards: jobs,
        type,
      });
      expect(form.jobCardId).toBe("job-b");
    }
    expect(
      createInitialModalForm({
        initialForm,
        jobCardFilter: "job-b",
        jobCards: jobs,
        type: "traveller",
      }).travelDate
    ).toBe("2026-12-05");
  });

  test("Does not guess a filtered Job Card or replace explicit work links", () => {
    const create = (initial = {}, jobCardFilter = "job-b", type = "traveller") =>
      createInitialModalForm({ initial, initialForm, jobCardFilter, jobCards: jobs, type });
    expect(create({}, "unavailable").jobCardId).toBe("");
    expect(create({}, "").jobCardId).toBe("");
    expect(create({ jobCardId: "job-a" }).jobCardId).toBe("job-a");
    expect(create({ entityId: "existing-traveller" }).jobCardId).toBe("");
    expect(create({ expenseType: "office" }, "job-b", "expense").jobCardId).toBe("");
    expect(create({}, "job-b", "proposal").jobCardId).toBe("");
    const linked = createInitialModalForm({
      initial: { travellerId: "traveller-a" },
      initialForm,
      jobCardFilter: "job-b",
      jobCards: jobs,
      travellers: [{ id: "traveller-a", jobCardId: "job-a" }],
      type: "ticket",
    });
    expect(linked.jobCardId).toBe("job-a");
    expect(linked.travellerId).toBe("traveller-a");
  });

  test("Hydrates job card forms only from the immutable Confirmed Offer", () => {
    const form = createInitialModalForm({
      access: { roles: [] },
      initial: { queryId: "query_1" },
      initialForm,
      jobCards: [],
      pnrs: [],
      proposals: [
        { id: "proposal_old", queryId: "query_1", updatedAt: "2026-01-01T00:00:00.000Z" },
        { id: "proposal_new", queryIds: ["query_1"], updatedAt: "2026-02-01T00:00:00.000Z" },
      ],
      queries: [
        {
          budgetAmount: 5000,
          clientName: "Acme",
          confirmedOffer: {
            airfarePerPax: 20_000,
            confirmedPax: 18,
            destination: "Baku",
            landCostPerPax: 45_000,
            profitPerPax: 12_000,
            proposalId: "proposal_old",
            sellingPricePerPax: 80_000,
            travelEndDate: "2026-10-08",
            travelStartDate: "2026-10-02",
            visaCostPerPax: 3000,
          },
          destination: "Dubai",
          id: "query_1",
          paxCount: 12,
          travelEndDate: "2026-08-06",
          travelStartDate: "2026-08-01",
        },
      ],
      travellers: [],
      type: "jobCard",
    });

    expect(form).toMatchObject({
      clientName: "Acme",
      confirmedPax: "18",
      destination: "Baku",
      proposalId: "proposal_old",
      queryId: "query_1",
      sellingPricePerPax: "80000",
      travelEndDate: "2026-10-08",
      travelStartDate: "2026-10-02",
    });
  });

  test("Defaults cement-scoped query creation to Cement", () => {
    const form = createInitialModalForm({
      access: { roles: ["Sales Cement"] },
      initial: {},
      initialForm,
      jobCards: [],
      pnrs: [],
      proposals: [],
      queries: [],
      travellers: [],
      type: "query",
    });

    expect(form.queryType).toBe("Cement");
  });
});

describe("JobCardProposalLinkPatch", () => {
  const proposals = [
    { id: "proposal_old", queryId: "query_1", updatedAt: "2026-01-01T00:00:00.000Z" },
    { id: "proposal_new", queryIds: ["query_1"], updatedAt: "2026-02-01T00:00:00.000Z" },
  ];

  test("Reports loading while focused Query detail is unavailable", () => {
    expect(
      jobCardProposalLinkPatch({
        form: { queryId: "query_1" },
        modal: "jobCard",
        proposals,
      })
    ).toEqual({ _confirmedOfferState: "loading" });
  });

  test("Rejects a list projection as Job Card commercial authority", () => {
    expect(
      jobCardProposalLinkPatch({
        form: { queryId: "query_1" },
        modal: "jobCard",
        proposals,
        queries: [
          {
            id: "query_1",
            proposalPreview: { proposalId: "proposal_projected" },
          },
        ],
      })
    ).toEqual({ _confirmedOfferState: "loading" });
  });

  test("Hydrates immutable Confirmed Offer values when focused query detail arrives", () => {
    expect(
      jobCardProposalLinkPatch({
        form: { confirmedPax: "2", queryId: "query_1", sellingPricePerPax: "" },
        modal: "jobCard",
        proposals,
        queries: [
          {
            confirmedOffer: {
              airfarePerPax: 20_000,
              confirmedPax: 18,
              destination: "Baku",
              landCostPerPax: 45_000,
              profitPerPax: 12_000,
              proposalId: "proposal_old",
              sellingPricePerPax: 80_000,
              travelEndDate: "2026-10-08",
              travelStartDate: "2026-10-02",
              visaCostPerPax: 3000,
            },
            id: "query_1",
            salesStatus: "Order Confirmed",
          },
        ],
      })
    ).toMatchObject({
      _confirmedOfferQueryId: "query_1",
      _confirmedOfferState: "ready",
      confirmedPax: "18",
      proposalId: "proposal_old",
      sellingPricePerPax: "80000",
    });
  });

  test("Skips existing Job Cards and does not trust a prefilled Proposal id", () => {
    expect(
      jobCardProposalLinkPatch({
        form: { entityId: "job_1", queryId: "query_1" },
        modal: "jobCard",
        proposals,
      })
    ).toBeNull();
    expect(
      jobCardProposalLinkPatch({
        form: { proposalId: "proposal_old", queryId: "query_1" },
        modal: "jobCard",
        proposals,
      })
    ).toEqual({ _confirmedOfferState: "loading" });
  });

  describe("Each reason a Job Card cannot be opened has its own state", () => {
    const offer = {
      approxMargin: 5,
      confirmedPax: 18,
      profitPerPax: 7,
      proposalId: "proposal_old",
    };
    const cleared = { approxMargin: "", profitPerPax: "", proposalId: "" };
    const patchFor = (row, form = {}) =>
      jobCardProposalLinkPatch({
        focusedQueryDetail: { id: "query_1", row },
        form: { queryId: "query_1", ...form },
        modal: "jobCard",
      });
    const query = (fields) => ({ confirmedOffer: null, id: "query_1", ...fields });
    const open = { contractingStatus: "Proposal in progress", salesStatus: "Proposal Sent" };

    test("Loading", () => {
      expect(patchFor(undefined)).toEqual({ _confirmedOfferState: "loading" });
    });

    for (const [state, name, row] of [
      ["unreadable", "a Query that is gone or not theirs", null],
      ["unconfirmed", "a Query nobody confirmed", query(open)],
      ["unconfirmed", "a lost one that kept its offer", query({ ...open, confirmedOffer: offer })],
      ["missing", "confirmed by Sales", query({ ...open, salesStatus: "Order Confirmed" })],
      [
        "missing",
        "confirmed in Contracting",
        query({ ...open, contractingStatus: "Order Confirmed" }),
      ],
    ]) {
      test(`${state}: ${name}`, () => {
        expect(patchFor(row)).toEqual({ _confirmedOfferState: state, ...cleared });
        expect(patchFor(row, { _confirmedOfferState: state })).toBeNull();
      });
    }

    for (const field of ["salesStatus", "contractingStatus"]) {
      test(`Ready: confirmed by ${field}, with its offer`, () => {
        const row = query({ ...open, confirmedOffer: offer, [field]: "Order Confirmed" });
        expect(patchFor(row)).toMatchObject({
          _confirmedOfferState: "ready",
          proposalId: "proposal_old",
        });
      });
    }
  });

  test("Hydrates once per selected Query so later edits are preserved", () => {
    expect(
      jobCardProposalLinkPatch({
        form: {
          _confirmedOfferQueryId: "query_1",
          _confirmedOfferState: "ready",
          confirmedPax: "22",
          queryId: "query_1",
        },
        modal: "jobCard",
        queries: [
          {
            confirmedOffer: { confirmedPax: 18, proposalId: "proposal_old" },
            id: "query_1",
            salesStatus: "Order Confirmed",
          },
        ],
      })
    ).toBeNull();
  });
});

describe("CreateFocusedEditModalForm", () => {
  test("Hydrates Query edit-only contact fields from focused detail", () => {
    expect(
      createFocusedEditModalForm("query", {
        clientName: "Acme",
        contactMobile: "+91 90000 00000",
        contactPerson: "Nina",
        id: "query_1",
        paxCount: 12,
        queryType: "MICE",
        source: "Referral",
        travelType: "International Travel",
      })
    ).toMatchObject({
      clientName: "Acme",
      contactMobile: "+91 90000 00000",
      contactPerson: "Nina",
      entityId: "query_1",
      source: "Referral",
    });
  });

  test("Hydrates Proposal and Job Card edit forms from focused detail", () => {
    expect(
      createFocusedEditModalForm("proposal", {
        airfarePerPax: 20_000,
        id: "proposal_1",
        queries: [{ id: "query_1" }, { id: "query_2" }],
        query: { id: "query_1", paxCount: 12 },
        queryId: "query_1",
        queryIds: ["query_1", "query_2"],
        sellingPrice: 80_000,
      })
    ).toMatchObject({
      entityId: "proposal_1",
      paxCount: "12",
      queryIds: ["query_1", "query_2"],
      sellingPrice: "80000",
    });
    expect(
      createFocusedEditModalForm("jobCard", {
        clientName: "Acme",
        confirmedPax: 12,
        id: "job_1",
        queryId: "query_1",
      })
    ).toMatchObject({
      clientName: "Acme",
      confirmedPax: "12",
      entityId: "job_1",
      queryId: "query_1",
    });
  });

  test("Preserves every linked query when focused Proposal detail exceeds the list preview", () => {
    const queryIds = Array.from({ length: 8 }, (_, index) => `query_${index + 1}`);
    expect(
      createFocusedEditModalForm("proposal", {
        id: "proposal_many",
        queries: queryIds.map((id) => ({ id })),
        query: { id: queryIds[0], paxCount: 24 },
        queryId: queryIds[0],
        queryIds,
      })
    ).toMatchObject({
      entityId: "proposal_many",
      queryIds,
    });
  });
});

test("A hydrated creation query recovers its margins after a pending read without replacing editable trip details", () => {
  const offer = {
    approxMargin: 25_000,
    confirmedPax: 10,
    profitPerPax: 12_000,
    proposalId: "p1",
    travelStartDate: "2026-11-02",
  };
  let form = {
    _confirmedOfferQueryId: "q1",
    _confirmedOfferState: "ready",
    confirmedPax: "12",
    queryId: "q1",
    travelStartDate: "2026-11-05",
  };
  form = {
    ...form,
    ...jobCardProposalLinkPatch({
      focusedQueryDetail: { id: "q1", row: undefined },
      form,
      modal: "jobCard",
    }),
  };
  expect(form._confirmedOfferState).toBe("loading");
  form = {
    ...form,
    ...jobCardProposalLinkPatch({
      focusedQueryDetail: {
        id: "q1",
        row: { confirmedOffer: offer, id: "q1", salesStatus: "Order Confirmed" },
      },
      form,
      modal: "jobCard",
    }),
  };
  expect(form).toMatchObject({
    _confirmedOfferState: "ready",
    approxMargin: "25000",
    confirmedPax: "12",
    profitPerPax: "12000",
    travelStartDate: "2026-11-05",
  });
});
