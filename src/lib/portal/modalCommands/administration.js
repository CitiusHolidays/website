import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { toNumber } from "@/lib/portal/formUtils";
import { allTogether } from "@/lib/portal/recordChanges";
import { getExpenseSplitTotal } from "@/lib/portal/workflow";
import { NOTHING_CHANGED, saveChanges, uploadToSaved, withoutBlankChoices } from "./saveChanges";

const LEAVE_DAYS = allTogether("startDate", "endDate", "leaveType");
/** The parts of one expense and their currency: a part means nothing without the others. */
const EXPENSE_AMOUNT = allTogether("cardAmount", "cashAmount", "epayAmount", "currency");
const REPORTING_MANAGER = allTogether("reportingManagerName", "reportingManagerStaffId");

const expenseValues = (form) => ({
  cardAmount: toNumber(form.cardAmount, 0),
  cashAmount: toNumber(form.cashAmount, 0),
  category: form.category,
  currency: form.currency,
  epayAmount: toNumber(form.epayAmount, 0),
  expenseDate: form.expenseDate,
  notes: form.notes,
  paidBy: form.paidBy,
  particulars: form.particulars,
  tourManagerName: form.tourManagerName,
});

const invoiceValues = (form) => ({
  dueDate: form.dueDate,
  expectedAmount: toNumber(form.expectedAmount, 0),
  invoiceNumber: form.invoiceNumber,
  receivedAmount: toNumber(form.receivedAmount, 0),
});

const leaveValues = (form) => ({
  endDate: form.endDate,
  leaveType: form.leaveType,
  reason: form.reason,
  startDate: form.startDate,
});

const staffValues = (form) => ({
  active: Boolean(form.staffActive),
  confirmationDate: form.confirmationDate,
  department: form.department,
  email: form.staffEmail,
  emailAlertRoles: form.emailAlertRoles || [],
  employmentStatus: form.employmentStatus,
  function: form.staffFunction,
  joiningDate: form.joiningDate,
  leaveHeadApproverId: form.leaveHeadApproverId || "",
  leavePolicyGroup: form.leavePolicyGroup,
  location: form.location,
  marriageLeaveUsed: Boolean(form.marriageLeaveUsed),
  maternityEventsUsed: toNumber(form.maternityEventsUsed, 0),
  mobile: form.mobile,
  name: form.staffName,
  paternityEventsUsed: toNumber(form.paternityEventsUsed, 0),
  reportingManagerName: form.reportingManagerName || "",
  reportingManagerStaffId: form.reportingManagerStaffId || "",
  roles: form.staffRoles,
});

export function createAdministrationModalCommands(deps) {
  return {
    approvalDecide: async (form) =>
      await deps.decideApproval({
        approvalId: form.approvalId,
        decisionNote: form.decisionNote,
        status: form.approvalStatus,
      }),
    expense: async (form) => {
      let expenseId = form.entityId;
      let written = true;
      if (expenseId) {
        written = await saveChanges(form, {
          choices: ["currency"],
          filledByServer: ["particulars", "tourManagerName"],
          send: (values) => deps.updateExpense({ expenseId: form.entityId, ...values }),
          together: EXPENSE_AMOUNT,
          toValues: expenseValues,
        });
      } else {
        const created = await deps.createExpense({
          ...withoutBlankChoices(expenseValues(form), ["currency"]),
          amount: getExpenseSplitTotal(form),
          jobCardId: form.expenseType === "jobCard" ? form.jobCardId : undefined,
        });
        expenseId = created?.id;
      }
      const files = (deps.pendingExpenseProofFiles ?? []).slice(0, 1);
      if (expenseId && files.length > 0) {
        await uploadToSaved({
          form,
          id: expenseId,
          noun: "expense",
          upload: () =>
            deps.uploadExpenseProofFiles({
              attachExpenseProof: deps.attachExpenseProof,
              expenseId,
              files,
              generateUploadUrl: deps.generateExpenseUploadUrl,
            }),
        });
      }
      return written || files.length > 0 || form._created ? undefined : NOTHING_CHANGED;
    },
    expenseReject: async (form) => {
      const rejection = {
        decisionNote: form.decisionNote,
        expenseId: form.expenseId,
        status: "Rejected",
      };
      if (form.rejectAs === "manager") {
        await deps.decideExpenseManager(rejection);
      } else {
        await deps.decideExpenseFinance({ ...rejection, reimbursementStatus: "Not Submitted" });
      }
      return "Expense rejected.";
    },
    invoice: async (form) => {
      if (!form.entityId) {
        await deps.createInvoice({ jobCardId: form.jobCardId, ...invoiceValues(form) });
        return;
      }
      const written = await saveChanges(form, {
        send: (values) => deps.updateInvoice({ invoiceId: form.entityId, ...values }),
        toValues: invoiceValues,
      });
      return written ? undefined : NOTHING_CHANGED;
    },
    leave_create: async (form) => {
      if (form.entityId) {
        const written = await saveChanges(form, {
          choices: ["leaveType"],
          send: (values) => deps.updateLeave({ leaveId: form.entityId, ...values }),
          together: LEAVE_DAYS,
          toValues: leaveValues,
        });
        return written ? undefined : NOTHING_CHANGED;
      }
      const leave = withoutBlankChoices(leaveValues(form), ["leaveType"]);
      if (deps.has(P.MANAGE_LEAVE)) {
        await deps.createLeave({
          staffId: form.staffId,
          ...leave,
          status: form.status || "Pending",
        });
      } else {
        await deps.createLeave(leave);
      }
    },
    staff: async (form) => {
      const values = withoutBlankChoices(staffValues(form), ["employmentStatus"]);
      if (form.staffId) {
        const written = await saveChanges(form, {
          // The command takes a whole staff record. The server writes only the fields in `seen`.
          send: ({ seen }) => deps.upsertStaff({ ...values, seen, staffId: form.staffId }),
          together: REPORTING_MANAGER,
          toValues: staffValues,
        });
        return written ? undefined : NOTHING_CHANGED;
      }
      const result = await deps.upsertStaff(values);
      return result?.created
        ? `Staff added. A verification email was sent to ${form.staffEmail}. They must verify their email before receiving a password setup link.`
        : undefined;
    },
  };
}
