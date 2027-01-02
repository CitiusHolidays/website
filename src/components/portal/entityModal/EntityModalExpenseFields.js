"use client";

import { formatMoney } from "@convex/lib/money";
import {
  FormFact,
  Input,
  QueryFilePicker,
  Select,
  Textarea,
} from "@/components/portal/PortalModalForm";
import { EXPENSE_CURRENCIES, EXPENSE_HEADS } from "@/lib/portal/constants";
import { expenseFormTotal } from "@/lib/portal/workflow";
import { propertiesWhen } from "../../../lib/runtimeValues";
import { EntityModalFieldSection } from "./EntityModalFieldSection";
import { EntityModalJobCardField } from "./EntityModalJobCardField";

const EXPENSE_TYPES = [
  { label: "Job Card", value: "jobCard" },
  { label: "Office / General", value: "office" },
];

export function EntityModalExpenseFields({
  modal,
  form,
  updateForm,
  patchForm,

  jobCards,

  pendingExpenseProofFiles,
  setPendingExpenseProofFiles,
  handleJobCardSelect,

  fieldErrors = {},
}) {
  const handleExpenseType = (value) =>
    patchForm({
      expenseType: value,
      ...propertiesWhen(value === "office", () => ({ jobCardId: "" })),
    });
  const { isSavedAlone, total } = expenseFormTotal(form);
  const handleProofFiles = (files) => setPendingExpenseProofFiles(files.slice(-1));
  return (
    <>
      {modal === "expense" && (
        <>
          <EntityModalFieldSection title="Expense">
            {form.entityId ? (
              <Input
                label="Expense Type"
                readOnly
                value={EXPENSE_TYPES.find((type) => type.value === form.expenseType)?.label ?? ""}
              />
            ) : (
              <Select
                label="Expense Type"
                onChange={handleExpenseType}
                options={EXPENSE_TYPES}
                value={form.expenseType}
              />
            )}
            {form.expenseType === "jobCard" && (
              <EntityModalJobCardField
                error={fieldErrors.jobCardId}
                form={form}
                handleJobCardSelect={handleJobCardSelect}
                jobCards={jobCards}
              />
            )}
            <Input
              formField="tourManagerName"
              label="Tour Manager"
              onChange={updateForm}
              value={form.tourManagerName}
            />
            <Input
              error={fieldErrors.expenseDate}
              fieldKey="expenseDate"
              formField="expenseDate"
              label="Expense Date"
              onChange={updateForm}
              type="date"
              value={form.expenseDate}
            />
            <Select
              error={fieldErrors.category}
              fieldKey="category"
              formField="category"
              label="Category"
              onChange={updateForm}
              options={[{ label: "Select category…", value: "" }, ...EXPENSE_HEADS]}
              required
              value={form.category}
            />
          </EntityModalFieldSection>
          <EntityModalFieldSection title="Amount">
            <Select
              formField="currency"
              label="Currency"
              onChange={updateForm}
              options={EXPENSE_CURRENCIES}
              value={form.currency}
            />
            <Input
              error={fieldErrors.cardAmount}
              fieldKey="cardAmount"
              formField="cardAmount"
              label="Card Amount"
              onChange={updateForm}
              type="number"
              value={form.cardAmount}
            />
            <Input
              error={fieldErrors.cashAmount}
              fieldKey="cashAmount"
              formField="cashAmount"
              label="Cash Amount"
              onChange={updateForm}
              type="number"
              value={form.cashAmount}
            />
            <Input
              error={fieldErrors.epayAmount}
              fieldKey="epayAmount"
              formField="epayAmount"
              label="E-Pay Amount"
              onChange={updateForm}
              type="number"
              value={form.epayAmount}
            />
            <FormFact
              detail={
                isSavedAlone
                  ? "Saved as one total. If you change a part, the parts become the total."
                  : undefined
              }
              label="Total Amount"
              value={formatMoney(total, form.currency)}
            />
          </EntityModalFieldSection>
          <EntityModalFieldSection title="Payment and proof">
            <Input
              error={fieldErrors.paidBy}
              fieldKey="paidBy"
              formField="paidBy"
              label="Paid By"
              onChange={updateForm}
              required
              value={form.paidBy}
            />
            <Textarea
              formField="particulars"
              label="Particulars"
              onChange={updateForm}
              value={form.particulars}
            />
            <div className="md:col-span-2">
              <QueryFilePicker
                files={pendingExpenseProofFiles}
                inputId="expense-proof-files"
                onChange={handleProofFiles}
              />
            </div>
          </EntityModalFieldSection>
        </>
      )}
    </>
  );
}
