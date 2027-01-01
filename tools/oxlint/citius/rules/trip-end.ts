import { GUARDS_PAGE, guardRule } from "../shared/allowances.ts";
import { type AstNode, memberName } from "../shared/ast.ts";

/** Reads both the Job Card's dates and the batch's, and keeps a record whose trip has none. */
const HELPER = "convex/crm/lib/retentionSchedule.ts";
const DELETES_BY_AGE = /^convex\/.*retention/i;
const TRIP_DATES = new Set(["travelEndDate", "travelStartDate"]);

export const tripEndRule = guardRule(
  {
    docs: { description: "Deleting after a trip asks one helper when the trip ended." },
    messages: {
      ownReading:
        "This works out when a trip ended by itself, and a postponed trip has old dates in one place and none in the other, so passports could be deleted early. Use travellerTripEndDate(job, batch) or jobCardTripEndDate(job, batches) from {{helper}}. See {{page}}, `{{guard}}`.",
    },
    type: "problem",
  },
  (path) => DELETES_BY_AGE.test(path) && path !== HELPER,
  ({ context, report }) => {
    const flag = (node: AstNode) =>
      report({
        data: { helper: HELPER, page: GUARDS_PAGE },
        guard: "trip-end",
        messageId: "ownReading",
        node,
      });
    return {
      MemberExpression(node) {
        if (TRIP_DATES.has(memberName(context.sourceCode, node) ?? "")) {
          flag(node);
        }
      },
      ObjectPattern(node) {
        for (const property of node.properties) {
          if (
            property.type === "Property" &&
            property.key.type === "Identifier" &&
            TRIP_DATES.has(property.key.name)
          ) {
            flag(property);
          }
        }
      },
    };
  }
);
