import { expect, test } from "bun:test";
import { getPermissionsForRoles } from "@/lib/portal/permissions";
import { jobCardRecordActions } from "./jobCardRecordActions";

const nothing = () => Promise.resolve();

/** What the page's menu says about sharing, on a Job Card that is shared with somebody. */
function sharing(roles, canEdit) {
  const access = { permissions: getPermissionsForRoles(roles), roles };
  const job = { canEdit, collaboratorStaffIds: ["colleague"], id: "job-1", status: "Open" };
  const { menu } = jobCardRecordActions(
    { access, formLinks: {}, job, openForm: nothing },
    { askToClose: nothing, copyCode: nothing, move: nothing, remove: nothing }
  );
  return menu.map(({ id }) => id).filter((id) => id.endsWith("share"));
}

test("the page offers Accounts sharing only on a Job Card they hold, and others as before", () => {
  for (const role of ["Accounts", "Accounts Head"]) {
    expect(sharing([role], false)).toEqual([]);
    expect(sharing([role], true)).toEqual(["share", "unshare"]);
    // A server older than the page does not say.
    expect(sharing([role])).toEqual(["share", "unshare"]);
    expect(sharing([role, "Operations"], false)).toEqual(["share", "unshare"]);
  }
  expect(sharing(["Operations Head"], false)).toEqual(["share", "unshare"]);
  expect(sharing(["Operations"], false)).toEqual([]);
});
