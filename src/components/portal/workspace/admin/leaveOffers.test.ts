import { expect, test } from "bun:test";
import { fromPartial } from "@total-typescript/shoehorn";
import { leaveOffers } from "./leaveRowModel";
import type { LeaveListRow } from "./leaveViewModel";

const own = fromPartial<LeaveListRow>({ staffId: "asha", status: "Pending" });
const approved = { ...own, status: "Approved" };
const asha = { access: { staffId: "asha" }, canManageLeave: false };
const ravi = { access: { staffId: "ravi" }, canManageLeave: false };
const hr = { access: { staffId: "hema" }, canManageLeave: true };

test("With an older server, which sends no answer, the role decides as it always did", () => {
  expect(leaveOffers(own, asha)).toEqual({ edit: true, remove: false });
  expect(leaveOffers(approved, asha)).toEqual({ edit: false, remove: false });
  expect(leaveOffers(own, ravi)).toEqual({ edit: false, remove: false });
  expect(leaveOffers(approved, hr)).toEqual({ edit: true, remove: true });
});

test("The server's answer counts where it is sent", () => {
  expect(leaveOffers({ ...own, canDelete: false, canEdit: false }, hr)).toEqual({
    edit: false,
    remove: false,
  });
  expect(leaveOffers({ ...approved, canDelete: true, canEdit: true }, asha)).toEqual({
    edit: true,
    remove: true,
  });
});
