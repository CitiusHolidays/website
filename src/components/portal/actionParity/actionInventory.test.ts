import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { discoverConvexRegistrations } from "../../../../config/release/convex-registration-inventory";
import { ACTIONS_WITHOUT_A_SAVE, RECORD_ACTIONS } from "./recordActions";
import { RECORD_KINDS, type RecordKind } from "./world.fixture";

/**
 * Reads the actions and saves from the code, so a new one cannot be left out of the generated test
 * beside this file, even when none of its made-up records shows it.
 */
const PORTAL = join(import.meta.dir, "..");
const HELP = "See docs/ACTION_FLAGS.md.";

/** The file in which each record's screen names its actions. */
const SCREENS = {
  approval: "record/approval/approvalRecordModel.ts",
  invoice: "record/recordDelete.ts",
  jobCard: "jobCard/jobCardRecordActions.ts",
  leave: "record/leave/leaveRecordModel.ts",
  query: "record/query/queryRecordModel.ts",
} satisfies Record<RecordKind, string>;

/** Saves on these records that no action of a record ends in, and why. */
const SAVES_WITHOUT_A_FLAG = new Map([
  ["finance.createExpense", "makes a record"],
  ["finance.createInvoice", "makes a record"],
  ["finance.decideExpenseFinance", "expenses have their own test"],
  ["finance.decideExpenseManager", "expenses have their own test"],
  ["finance.removeExpense", "expenses have their own test"],
  ["finance.submitExpenseForApproval", "expenses have their own test"],
  ["finance.updateExpense", "expenses have their own test"],
  ["finance.updateExpenseStatus", "expenses have their own test"],
  ["jobCards.createChecklistTask", "a part of the Job Card's page, not an action on the card"],
  ["jobCards.createFromQuery", "makes a record"],
  ["jobCards.removeChecklistTask", "a part of the Job Card's page, not an action on the card"],
  ["jobCards.setAppPilot", "a part of the Job Card's page, not an action on the card"],
  ["jobCards.updateChecklist", "a part of the Job Card's page, not an action on the card"],
  ["jobCards.updateChecklistTask", "a part of the Job Card's page, not an action on the card"],
  ["jobCards.updateTravelBatch", "an action on a Travel Batch"],
  ["leave.create", "makes a record"],
  ["queries.assignContracting", "an older form of assignQueryTeams, which is tried"],
  ["queries.assignJobCardCreator", "offered in the Job Card queue, not on the query"],
  ["queries.assignQueryTicketing", "an older form of assignQueryTeams, which is tried"],
  ["queries.create", "makes a record"],
  ["queries.moveContractingPipelineStage", "a card dragged on the board, which has its own rules"],
  ["queries.moveSalesPipelineStage", "a card dragged on the board, which has its own rules"],
]);
const MODULES = ["approvals", "finance", "jobCards", "leave", "queries"];

/** The ids of the actions a file names: `{ id: "edit", onSelect }`, `opens("edit", …)` and the like. */
function namedActions(source: string) {
  const ids = new Set<string>();
  const visit = (node: ts.Node) => {
    if (ts.isObjectLiteralExpression(node)) {
      const fields = new Map(
        node.properties.flatMap((field) =>
          field.name && ts.isIdentifier(field.name) ? [[field.name.text, field] as const] : []
        )
      );
      const id = fields.get("id");
      if (
        fields.has("onSelect") &&
        id &&
        ts.isPropertyAssignment(id) &&
        ts.isStringLiteral(id.initializer)
      ) {
        ids.add(id.initializer.text);
      }
    }
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      ["decision", "opens"].includes(node.expression.text)
    ) {
      const [id] = node.arguments;
      if (id && ts.isStringLiteral(id)) {
        ids.add(id.text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile("screen.ts", source, ts.ScriptTarget.Latest, true));
  return [...ids];
}

test.each([...RECORD_KINDS])("Every action the %s screen names is tried on the server", (kind) => {
  const named = namedActions(readFileSync(join(PORTAL, SCREENS[kind]), "utf8"));
  expect(named).not.toEqual([]);
  const known = new Set([
    ...Object.keys(RECORD_ACTIONS[kind]),
    ...Object.keys(ACTIONS_WITHOUT_A_SAVE[kind]),
  ]);
  expect(
    named.filter((id) => !known.has(id)),
    `${SCREENS[kind]} names an action that nothing tries. Add it to actionParity/recordActions.ts with the save it ends in. ${HELP}`
  ).toEqual([]);
});

/** Read once, before the tests: the whole backend takes seconds to parse on a slow machine. */
const REGISTRATIONS = discoverConvexRegistrations(
  join(PORTAL, "../../../convex"),
  new Set(["crm/commercialFiles.ts:mutationWithAccess"])
);

test("Every save on these records is tried, or has a reason why not", () => {
  const tried = new Set(
    [
      ...readFileSync(join(import.meta.dir, "recordActions.ts"), "utf8").matchAll(
        /api\.crm\.(\w+\.\w+)/g
      ),
    ].map(([, name]) => name)
  );
  const saves = REGISTRATIONS.flatMap(({ kind, module, name }) => {
    const owner = module.replace("crm/", "");
    return kind === "mutation" && MODULES.includes(owner) ? [`${owner}.${name}`] : [];
  });
  expect(saves.length).toBeGreaterThan(30);
  expect(
    saves.filter((save) => !(tried.has(save) || SAVES_WITHOUT_A_FLAG.has(save))),
    `A save that nothing tries. If a screen offers it on a record, add it to actionParity/recordActions.ts. If not, say why in SAVES_WITHOUT_A_FLAG. ${HELP}`
  ).toEqual([]);
  expect(
    [...SAVES_WITHOUT_A_FLAG.keys()].filter((save) => !saves.includes(save)),
    "These saves are gone: take them out of SAVES_WITHOUT_A_FLAG."
  ).toEqual([]);
});
