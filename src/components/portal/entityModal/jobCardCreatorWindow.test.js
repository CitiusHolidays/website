import { expect, test } from "bun:test";
import { changeForm } from "@/lib/portal/recordChanges";
import { AssignJobCardCreatorFields } from "./EntityModalAssignFieldSections";

test("another Query in the Job Card creator window keeps the person already picked", () => {
  let form = { queryId: "query-1", staffId: "accountant-1" };
  const fields = AssignJobCardCreatorFields({
    accountsTeamOptions: [{ label: "Asha", value: "accountant-1" }],
    form,
    patchForm: (patch) => {
      form = changeForm(form, form, patch);
    },
    queries: [],
    updateForm: (field, value) => {
      form = changeForm(form, form, { [field]: value });
    },
  });
  const [query] = fields.props.children;
  expect(query.props.label).toBe("Query");
  query.props.onChange("query-2");
  expect(form).toMatchObject({ queryId: "query-2", staffId: "accountant-1" });
});
