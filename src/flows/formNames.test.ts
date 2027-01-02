import { expect, test } from "bun:test";
import { MODAL_COMMAND_IDS, type ModalCommandId } from "@/lib/portal/modalCommandAdapter";
import { FORM_NAMES } from "./formNames";

/** Forms of the shared panel that no button of the walk opens. Each has a list that holds its record. */
const NOT_WALKED: ModalCommandId[] = [
  "assignContracting",
  "assignJobCardCreator",
  "assignQueryTicketing",
  "removeJobCardCollaborator",
  "removeProposalCollaborator",
  "traveller",
];

test("Every form of the shared panel says in the walk whose it is", () => {
  const walked = new Set([...FORM_NAMES.values()].map(({ modal }) => modal));
  const unwalked = MODAL_COMMAND_IDS.filter((modal) => !walked.has(modal));
  expect(unwalked, "add the form to everyFormForRole.flow.tsx and to formNames.ts").toEqual(
    NOT_WALKED
  );
});
