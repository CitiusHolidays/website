import { describe, expect, test } from "bun:test";
import { CONTRACTING_STATUSES, PIPELINE_STAGES } from "../../src/lib/portal/constants";
import { getPipelineStage, getSalesPipelineStage } from "../../src/lib/portal/workflow";
import {
  assertContractingPipelineBoardMove,
  CONTRACTING_PIPELINE_COLUMNS,
  getAllowedContractingPipelineBoardTargets,
  isContractingPipelineBoardLocked,
  resolveContractingPipelineColumn,
} from "./contractingPipelinePolicy";
import { stageChangeStamps } from "./queryStatusPolicy";
import { LEAD_STAGES } from "./queryValidators";
import { resolveSalesPipelineStage } from "./salesPipelinePolicy";

describe("Contracting Pipeline Policy", () => {
  test("Only offers the existing Send to Sales handoff", () => {
    expect(getAllowedContractingPipelineBoardTargets("Query Received")).toEqual([]);
    expect(getAllowedContractingPipelineBoardTargets("Proposal in progress")).toEqual([
      "Proposal sent",
    ]);
    expect(getAllowedContractingPipelineBoardTargets("Proposal sent")).toEqual([]);
  });

  test("Accepts Proposal in progress to Proposal sent", () => {
    expect(() =>
      assertContractingPipelineBoardMove({
        currentStage: "Proposal in progress",
        query: { contractingStatus: "Proposal in progress" },
        targetStage: "Proposal sent",
      })
    ).not.toThrow();
  });

  test("Requires proposal creation before board movement", () => {
    expect(() =>
      assertContractingPipelineBoardMove({
        currentStage: "Query Received",
        query: { contractingStatus: "Query Received" },
        targetStage: "Proposal in progress",
      })
    ).toThrow("Create the proposal before moving this query");
  });

  test.each(["Date/Destination Change Required", "Order Confirmed", "Order Lost"])(
    "Locks Sales Decision outcome %s",
    (contractingStatus) => {
      const query = { contractingStatus };
      expect(isContractingPipelineBoardLocked(query)).toBe(true);
      expect(() =>
        assertContractingPipelineBoardMove({
          currentStage: contractingStatus,
          query,
          targetStage: "Proposal sent",
        })
      ).toThrow("Use Sales Decision");
    }
  );

  test("Locks records Sales has already decided", () => {
    expect(
      isContractingPipelineBoardLocked({ salesStatus: "Date/Destination Change Required" })
    ).toBe(true);
  });
});

describe("Board columns match the Staff Workspace", () => {
  const contractingStatuses = [...CONTRACTING_STATUSES, "Order Lost", "Unknown", "", undefined];
  const salesStatuses = [
    "Proposal in discussion",
    "Change in destination",
    "Date/Destination Change Required",
    "Order Confirmed",
    "Order Lost",
    undefined,
  ];
  const leadStages = [...LEAD_STAGES, "Closed", "", undefined];

  test("Contracting columns keep the board order", () => {
    expect<string[]>([...CONTRACTING_PIPELINE_COLUMNS]).toEqual(PIPELINE_STAGES);
  });

  test("Every status combination lands in the column the board shows", () => {
    for (const contractingStatus of contractingStatuses) {
      for (const salesStatus of salesStatuses) {
        const query = { contractingStatus, salesStatus };
        expect<string>(resolveContractingPipelineColumn(query)).toBe(getPipelineStage(query));
        for (const leadStage of leadStages) {
          const staged = { ...query, leadStage };
          expect<string>(resolveSalesPipelineStage(staged)).toBe(getSalesPipelineStage(staged));
        }
      }
    }
  });
});

describe("Stage change stamps", () => {
  const open = {
    contractingStatus: "Proposal in progress",
    leadStage: "Negotiation",
    salesStatus: "Proposal in discussion",
  } as const;

  test("Stamps only the board whose column changed", () => {
    expect(stageChangeStamps(open, { leadStage: "Proposal" }, 500)).toEqual({
      salesStageChangedAt: 500,
    });
    expect(stageChangeStamps(open, { contractingStatus: "Proposal sent" }, 500)).toEqual({
      contractingStageChangedAt: 500,
    });
    expect(stageChangeStamps(open, open, 500)).toEqual({});
  });

  test("Relabelling Closed as Lost is not a stage change", () => {
    expect(stageChangeStamps({ ...open, leadStage: "Closed" }, { leadStage: "Lost" }, 500)).toEqual(
      {}
    );
  });

  test("A row without a Lead Stage moves on the sales board with its contracting status", () => {
    expect(
      stageChangeStamps(
        { contractingStatus: "Proposal in progress", salesStatus: "Proposal in discussion" },
        { contractingStatus: "Proposal sent" },
        500
      )
    ).toEqual({ contractingStageChangedAt: 500, salesStageChangedAt: 500 });
  });

  test("Saving the derived Lead Stage of an unstaged row is not a stage change", () => {
    expect(
      stageChangeStamps(
        { contractingStatus: "Proposal sent", salesStatus: "Proposal in discussion" },
        { leadStage: "Proposal" },
        500
      )
    ).toEqual({});
  });

  test("Contracting progress on a confirmed Query stays in Order Confirmed", () => {
    expect(
      stageChangeStamps(
        { ...open, leadStage: "Confirmation", salesStatus: "Order Confirmed" },
        { contractingStatus: "Query Received" },
        500
      )
    ).toEqual({});
  });
});
