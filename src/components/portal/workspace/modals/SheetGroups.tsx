"use client";

import { FormNote, Select } from "@/components/portal/PortalModalForm";

export interface SheetGroup {
  guests: number;
  name: string;
}
export interface JobCardGroup {
  code: string;
  label: string;
}

/**
 * The groups a sheet names that the Job Card does not have under that name. A Job Card numbers its own
 * groups (B01, B02), so the person uploading says which of them each one is.
 */
export function SheetGroups({
  chosen,
  groups,
  onChoose,
  onJobCard,
}: {
  chosen: Record<string, string>;
  groups: SheetGroup[];
  onChoose: (name: string, code: string) => void;
  onJobCard: JobCardGroup[];
}) {
  if (groups.length === 0) {
    return null;
  }
  const named = groups.map(({ guests, name }) => `${name} (${guests})`).join(", ");
  if (onJobCard.length === 0) {
    return (
      <FormNote>
        These groups are not on this Job Card yet: {named}. The guests are saved without a group.
        Make the groups with Add Travel Batch in the … menu of the Job Card, then upload the sheet
        again and say which group is which.
      </FormNote>
    );
  }
  return (
    <section className="col-span-full min-w-0 space-y-2">
      <h3 className="font-medium text-brand-dark text-sm">Groups of the sheet</h3>
      <FormNote>
        The Job Card has its own numbers for its groups. Say which one each group of the sheet is. A
        guest of a group you leave out keeps the group they have, or has none.
      </FormNote>
      <div className="grid gap-4 md:grid-cols-2">
        {groups.map(({ guests, name }) => (
          <Select
            key={name}
            label={`${name} (${guests})`}
            onChange={(code: string) => onChoose(name, code)}
            options={[
              { label: "Leave as it is", value: "" },
              ...onJobCard.map(({ code, label }) => ({ label, value: code })),
            ]}
            value={chosen[name] ?? ""}
          />
        ))}
      </div>
    </section>
  );
}
