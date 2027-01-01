"use node";

import { ConvexError, v } from "convex/values";
import { api, internal } from "../_generated/api";
import { action } from "../_generated/server";
import { encryptPassportFields, passportNumberFacts } from "../lib/encryption";
import { isRuntimeNumber } from "../lib/runtimeValues";
import {
  checkedPassportFields,
  hasUnrealDate,
  type PassportCheckDecision,
  passportCheckDecisionValidator,
  passportCorrectionReasonValidator,
  passportFieldsProblem,
  passportFieldsValidator,
  passportVerificationProblem,
  shownTravellerNameValidator,
} from "./lib/passportCheckRules";
import { passportFieldNames } from "./lib/passportFields";
import { PERMISSIONS } from "./lib/rolePolicy";
import { indiaCalendarDate } from "./referenceTimePolicy";
import { normalizeIsoDate } from "./travellerGuardianPolicy";

/**
 * Decides the staff check of one passport: verified, or a correction with its reason. The fields
 * sent are the whole set the reviewer looked at and replace what is stored. They are validated
 * and encrypted here, so no mutation sees them in the clear; authority, the reviewed name and
 * revision and duplicate numbers are checked in the transaction that writes the decision.
 */
export const decidePassportCheck = action({
  args: {
    /** The page reads who has the same number from the answer. An older one gets an error without it. */
    answersDuplicate: v.optional(v.boolean()),
    decision: passportCheckDecisionValidator,
    fields: passportFieldsValidator,
    /** Needed for a correction, ignored for a verification. */
    reason: v.optional(passportCorrectionReasonValidator),
    /** The revision `openPassportCheck` returned with the fields the reviewer checked. */
    revision: v.number(),
    /** The name `openPassportCheck` returned, which the reviewer compared with the passport. */
    shownName: shownTravellerNameValidator,
    travellerId: v.string(),
  },
  handler: async (
    ctx,
    args
  ): Promise<{ duplicateOf: string } | { revision: number; status: PassportCheckDecision }> => {
    const access = await ctx.runQuery(api.crm.staff.getMyPortalAccess);
    if (!(access?.allowed && access.permissions.includes(PERMISSIONS.MANAGE_VISA))) {
      throw new ConvexError("FORBIDDEN");
    }
    if (args.decision === "correction_required" && !args.reason) {
      throw new ConvexError("Choose what needs correcting.");
    }
    const fields = checkedPassportFields(args.fields);
    const problem =
      passportFieldsProblem(fields, indiaCalendarDate(Date.now())) ??
      (args.decision === "verified" ? passportVerificationProblem(fields) : null);
    if (problem) {
      throw new ConvexError(problem);
    }
    const saved: number | { duplicateOf: string } = await ctx.runMutation(
      internal.crm.passportCheck.recordPassportDecision,
      {
        decision: args.decision,
        encryptedPayload: encryptPassportFields(fields),
        expiryDate: normalizeIsoDate(fields.expiryDate) ?? undefined,
        hasFields: passportFieldNames(fields).length > 0,
        hasUnrealDate: hasUnrealDate(fields),
        ...passportNumberFacts(fields.number),
        reason: args.reason,
        revision: args.revision,
        shownName: args.shownName,
        travellerId: args.travellerId,
      }
    );
    if (isRuntimeNumber(saved)) {
      return { revision: saved, status: args.decision };
    }
    if (args.answersDuplicate) {
      return saved;
    }
    throw new ConvexError(
      "Another traveller on this Job Card has the same passport number. Correct one of them before marking this passport verified."
    );
  },
  returns: v.union(
    v.object({ revision: v.number(), status: passportCheckDecisionValidator }),
    v.object({ duplicateOf: v.string() })
  ),
});
