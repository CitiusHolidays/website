"use client";

import { PortalViewToggle } from "@/components/portal/PortalViewToggle";
import { Select } from "@/components/ui/application-select";

const MOST_TABS = 3;

export interface TripGroup {
  code: string;
  id: string;
}

/** Which group's phone is drawn, where travellers of one group see other things than those of another. */
export function PhoneGroup({
  groups,
  onChange,
  value,
}: {
  groups: readonly TripGroup[];
  onChange: (id: string) => void;
  value: string;
}) {
  const label = "Whose phone";
  const options = groups.map(({ code, id }) => ({ label: code, value: id }));
  return groups.length > MOST_TABS ? (
    <Select
      aria-label={label}
      className="portal-field w-36"
      onValueChange={onChange}
      options={options}
      value={value}
    />
  ) : (
    <PortalViewToggle label={label} onChange={onChange} options={options} value={value} />
  );
}
