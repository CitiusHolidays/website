"use node";

import { ConvexError, v } from "convex/values";
import { api, internal } from "../_generated/api";
import { action } from "../_generated/server";
import {
  decryptPassportDetails,
  encryptPassportFields,
  passportNumberFacts,
} from "../lib/encryption";
import { isRuntimeNumber } from "../lib/runtimeValues";
import {
  checkedPassportFields,
  hasUnrealDate,
  NOT_ONLY_DATES,
  type PassportCheckDecision,
  passportCheckDecisionValidator,
  passportCorrectionReasonValidator,
  passportFieldsProblem,
  passportFieldsValidator,
  passportVerificationProblem,
  shownTravellerNameValidator,
} from "./lib/passportCheckRules";
import { newPassportProblems, passportDatesProblems, typedPassport } from "./lib/passportDates";
import { knownPassportFields, passportFieldNames } from "./lib/passportFields";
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

/** The stored fields. What this server cannot open is refused in words that say what to do instead. */
function openedFields(payload: string) {
  let fields: ReturnType<typeof decryptPassportDetails> | null = null;
  try {
    fields = decryptPassportDetails(payload);
  } catch {
    // Said below, in the words the person needs. What could not be opened is no secret of theirs to log.
  }
  if (!fields) {
    throw new ConvexError(NOT_ONLY_DATES);
  }
  return knownPassportFields({ ...fields });
}

/**
 * Saves the issue date and the expiry date of one passport, and nothing else: for somebody who has the
 * passport in hand and puts a wrong day right. The other details keep their very words. Like a
 * decision, the dates are checked and encrypted here, so no mutation sees them in the clear.
 */
export const savePassportDates = action({
  args: {
    expiryDate: v.string(),
    /** Blank only where no issue date is saved. */
    issueDate: v.string(),
    /** The revision `openPassportCheck` returned with the dates that were on screen. */
    revision: v.number(),
    travellerId: v.string(),
  },
  handler: async (ctx, args): Promise<{ revision: number }> => {
    const access = await ctx.runQuery(api.crm.staff.getMyPortalAccess);
    if (!(access?.allowed && access.permissions.includes(PERMISSIONS.MANAGE_VISA))) {
      throw new ConvexError("FORBIDDEN");
    }
    const { revision, travellerId } = args;
    const payload: string = await ctx.runQuery(internal.crm.passportCheck.detailsForDates, {
      revision,
      travellerId,
    });
    const stored = openedFields(payload);
    const dates = { expiryDate: args.expiryDate.trim(), issueDate: args.issueDate.trim() };
    const { expiryDate, issueDate } = passportDatesProblems(
      dates,
      stored,
      indiaCalendarDate(Date.now())
    );
    const problem = [issueDate, expiryDate].filter(Boolean).join(" ");
    if (problem) {
      throw new ConvexError(problem);
    }
    if (
      dates.expiryDate === (stored.expiryDate ?? "") &&
      dates.issueDate === (stored.issueDate ?? "")
    ) {
      throw new ConvexError("These dates are saved already. Type the ones on the passport.");
    }
    return {
      revision: await ctx.runMutation(internal.crm.passportCheck.recordPassportDates, {
        encryptedPayload: encryptPassportFields({ ...stored, ...dates }),
        revision,
        travellerId,
      }),
    };
  },
  returns: v.object({ revision: v.number() }),
});

/**
 * Saves the new passport of somebody: its number, issue date and expiry date together or none of them.
 * The details that belong to the person stay. Checked and encrypted here, like a decision; who has the
 * same number already is returned and not thrown, because an error is logged.
 */
export const saveNewPassport = action({
  args: {
    expiryDate: v.string(),
    issueDate: v.string(),
    number: v.string(),
    /** Set after the person read a colleague's newer details and decided to save over them. */
    overNewer: v.optional(v.boolean()),
    /** The revision `openPassportCheck` returned with the passport that was on screen. */
    revision: v.number(),
    travellerId: v.string(),
  },
  handler: async (ctx, args): Promise<{ duplicateOf: string } | { revision: number }> => {
    const access = await ctx.runQuery(api.crm.staff.getMyPortalAccess);
    if (!(access?.allowed && access.permissions.includes(PERMISSIONS.MANAGE_VISA))) {
      throw new ConvexError("FORBIDDEN");
    }
    const { revision, travellerId } = args;
    const payload: string = await ctx.runQuery(internal.crm.passportCheck.detailsForDates, {
      revision,
      travellerId,
    });
    const stored = openedFields(payload);
    const typed = typedPassport(args);
    const { expiryDate, issueDate, number } = newPassportProblems(
      typed,
      stored,
      indiaCalendarDate(Date.now())
    );
    const problem = [number, issueDate, expiryDate].filter(Boolean).join(" ");
    if (problem) {
      throw new ConvexError(problem);
    }
    // Printed for each passport anew, so the old one's place of issue is not the new one's.
    const { placeOfIssue: _old, ...ofThePerson } = stored;
    const saved: number | { duplicateOf: string } = await ctx.runMutation(
      internal.crm.passportCheck.recordNewPassport,
      {
        encryptedPayload: encryptPassportFields({ ...ofThePerson, ...typed }),
        overNewer: args.overNewer,
        revision,
        travellerId,
      }
    );
    return isRuntimeNumber(saved) ? { revision: saved } : saved;
  },
  returns: v.union(v.object({ revision: v.number() }), v.object({ duplicateOf: v.string() })),
});
