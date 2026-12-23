"use client";

import { FormNote, Input, Select } from "@/components/portal/PortalModalForm";
import { LEAVE_TYPES, PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { linkedRecordName } from "@/lib/portal/entityModalLinks";
import { EntityModalFieldSection } from "./EntityModalFieldSection";

function leaveBalanceRowsForDisplay(leaveBalanceRows) {
  if (leaveBalanceRows === null) {
    return null;
  }

  const rowsByType = new Map((leaveBalanceRows || []).map((row) => [row.leaveType, row]));
  return LEAVE_TYPES.map((leaveType) => {
    const row = rowsByType.get(leaveType);
    if (row) {
      return {
        detail: row.fiscalYear || "",
        leaveType,
        value: Number(row.availableDays || 0).toFixed(1),
      };
    }
    if (leaveType === "Leave Without Pay") {
      return {
        detail: "No balance limit",
        leaveType,
        value: "Unpaid",
      };
    }
    return {
      detail: "No balance row",
      leaveType,
      value: "-",
    };
  });
}

function LeaveBalances({ rows }) {
  if (rows === null) {
    return <p className="col-span-full text-brand-muted text-sm">Loading leave balances...</p>;
  }
  return (
    <dl className="col-span-full grid grid-cols-2 gap-x-6 gap-y-3.5 sm:grid-cols-3">
      {rows.map((row) => (
        <div className="min-w-0" key={row.leaveType}>
          <dt className="text-[length:var(--portal-meta-size)] text-brand-muted">
            {row.leaveType}
          </dt>
          <dd className="mt-0.5 font-semibold text-brand-dark text-sm tabular-nums">{row.value}</dd>
          {row.detail ? (
            <dd className="text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
              {row.detail}
            </dd>
          ) : null}
        </div>
      ))}
    </dl>
  );
}

/** Whose leave it is. HR chooses when recording it; nobody can move it to someone else later. */
function LeaveEmployeeField({ form, has, team, updateForm }) {
  if (!has(P.MANAGE_LEAVE)) {
    return null;
  }
  const options = team.map((member) => ({
    label: `${member.name} (${member.department || "General"})`,
    value: member.id,
  }));
  return form.entityId ? (
    <Input label="Employee" readOnly value={linkedRecordName(options, form, form.staffId)} />
  ) : (
    <Select
      formField="staffId"
      label="Employee"
      onChange={updateForm}
      options={options}
      required
      value={form.staffId}
    />
  );
}

export function EntityModalLeaveFields({
  modal,
  form,
  updateForm,

  has,

  team,

  leaveImpact,
  leaveBalanceRows,
}) {
  const balanceRowsForDisplay = leaveBalanceRowsForDisplay(leaveBalanceRows);

  return (
    <>
      {modal === "leave_create" && (
        <>
          <EntityModalFieldSection title="Dates and reason">
            <LeaveEmployeeField form={form} has={has} team={team} updateForm={updateForm} />
            <Select
              formField="leaveType"
              label="Leave Type"
              onChange={updateForm}
              options={LEAVE_TYPES}
              value={form.leaveType}
            />
            <Input
              formField="startDate"
              label="Start Date"
              onChange={updateForm}
              required
              type="date"
              value={form.startDate}
            />
            <Input
              formField="endDate"
              label="End Date"
              onChange={updateForm}
              required
              type="date"
              value={form.endDate}
            />
            <Input
              formField="reason"
              label="Reason for Leave"
              onChange={updateForm}
              placeholder="e.g. Annual Leave, Medical, Personal"
              required
              value={form.reason}
            />
          </EntityModalFieldSection>
          <EntityModalFieldSection title="Leave balances">
            <LeaveBalances rows={balanceRowsForDisplay} />
            {leaveImpact ? (
              <FormNote tone={leaveImpact.allowed ? "success" : "danger"}>
                {leaveImpact.allowed
                  ? `${leaveImpact.days} day(s). Balance after approval: ${Number(
                      leaveImpact.balanceAfter || 0
                    ).toFixed(1)}.`
                  : leaveImpact.reason}
              </FormNote>
            ) : null}
          </EntityModalFieldSection>
        </>
      )}
    </>
  );
}
