"use client";

import { Input, Select } from "@/components/portal/PortalModalForm";
import {
  jobCardSelectOptions,
  linkedRecordName,
  withLinkedRecord,
} from "@/lib/portal/entityModalLinks";

/** The Job Card a record belongs to: chosen when it is added, and fixed from then on. */
export function EntityModalJobCardField({ error, form, handleJobCardSelect, jobCards }) {
  const options = jobCardSelectOptions(jobCards, { required: true });
  if (form.entityId) {
    return (
      <Input label="Job Card" readOnly value={linkedRecordName(options, form, form.jobCardId)} />
    );
  }
  return (
    <Select
      error={error}
      fieldKey="jobCardId"
      label="Job Card"
      onChange={handleJobCardSelect}
      options={withLinkedRecord(options, form, form.jobCardId)}
      required
      value={form.jobCardId}
    />
  );
}
