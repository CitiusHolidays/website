import { describe, expect, test } from "bun:test";
import { fromPartial } from "@total-typescript/shoehorn";
import { resolveAlertLabelToStaff } from "./leaveApprovers";
import { expandNotificationEmailRoles } from "./lib/notifications";
import { ALL_ROLES, PAYMENT_TERMS, paymentTermsFor } from "./lib/rolePolicy";

const HEAD = /^(?:Head of (\w+)|(\w+) Head)$/;

describe("Who is told", () => {
  test("the head of a team gets what is sent to the team", () => {
    const heads = ALL_ROLES.flatMap((role) => {
      const [, after, before] = HEAD.exec(role) ?? [];
      const team = after ?? before;
      return team && ALL_ROLES.some((other) => other === team) ? [{ head: role, team }] : [];
    });
    expect(heads.length).toBeGreaterThan(3);
    for (const { head, team } of heads) {
      expect(expandNotificationEmailRoles([team])).toEqual([team, head]);
      expect(expandNotificationEmailRoles([head])).toEqual([head]);
    }
  });

  test("somebody who left approves nothing, also when only they have the name", () => {
    const person = (name: string, active: boolean) =>
      fromPartial<Parameters<typeof resolveAlertLabelToStaff>[0][number]>({
        active,
        name,
        roles: ["Directors"],
      });
    const [left, stays] = [person("A Director", false), person("B Director", true)];
    expect(resolveAlertLabelToStaff([left, stays], "Directors")).toBe(stays);
    expect(resolveAlertLabelToStaff([left], "Directors")).toBeNull();
  });
});

test("the advance a customer pays is as agreed for each kind of query", () => {
  // Changing what customers are asked to pay up front is changed here too, on purpose.
  expect(PAYMENT_TERMS).toEqual({
    B2B: { max: 100, min: 80 },
    Cement: { max: 90, min: 70 },
    "Cement Bidding": { max: 100, min: 70 },
    "Family Group": { max: 100, min: 90 },
    FIT: { max: 100, min: 90 },
    MICE: { max: 90, min: 70 },
    "MICE Bidding": { max: 90, min: 70 },
    Spiritual: { max: 100, min: 100 },
  });
  expect(paymentTermsFor("MICE")).toMatchObject({
    maxAdvancePercent: 90,
    minAdvancePercent: 70,
  });
  expect(paymentTermsFor("A kind nobody has heard of")).toMatchObject({
    maxAdvancePercent: 100,
    minAdvancePercent: 70,
  });
});
