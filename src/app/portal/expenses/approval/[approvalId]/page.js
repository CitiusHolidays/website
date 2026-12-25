import { anyApi } from "convex/server";
import { redirect } from "next/navigation";
import ApprovalExpenseUnavailable from "@/components/portal/ApprovalExpenseUnavailable";
import PortalNavigationPalette from "@/components/portal/PortalNavigationPalette";
import { fetchAuthQuery, getToken } from "@/lib/auth-server";
import { getNotificationHref } from "@/lib/portal/notificationPaths";

/**
 * Where "Approval Approved", "Approval Rejected" and "Approval Needs Info" lead. The notice carries
 * the request's id, also in notices sent long ago, and goes to the person who asked, who may not open
 * Approvals. So this finds the expense on the server and replaces the address with it. The server
 * answers null when the expense is gone or closed to the caller, and the page offers the list instead.
 */
export default async function PortalApprovalExpensePage({ params }) {
  const [{ approvalId }, token] = await Promise.all([params, getToken()]);
  // Without a session the portal layout sends the visitor to sign in and back here.
  const expenseId = token
    ? await fetchAuthQuery(anyApi.crm.approvals.getExpenseIdForApproval, { approvalId }, { token })
    : null;
  if (expenseId) {
    redirect(getNotificationHref({ entityId: expenseId, entityType: "expense", title: "" }));
  }
  return (
    <PortalNavigationPalette>
      <ApprovalExpenseUnavailable />
    </PortalNavigationPalette>
  );
}
