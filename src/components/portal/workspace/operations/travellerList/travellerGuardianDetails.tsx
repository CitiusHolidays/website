import type { ReactNode } from "react";
import type { PortalTravellerListRow } from "../../portalViewTypes";
import { MinorGuardianLines } from "./TravellerCells";

/** Minor status and up to two guardian links (ADR 0018). Null when nothing is recorded. */
export function travellerGuardianDetails(row: PortalTravellerListRow): ReactNode {
  const minors = row.guardianOf ?? [];
  const unmatched = row.guardianSheetReferences ?? [];
  if (row.isMinor) {
    return <MinorGuardianLines row={row} />;
  }
  if (minors.length > 0) {
    return `Guardian of ${minors.map((minor) => minor.fullName).join(", ")}`;
  }
  if (unmatched.length > 0) {
    return (
      <span className="text-portal-attention">
        Age not recorded · sheet {unmatched.length === 1 ? "guardian" : "guardians"}:{" "}
        {unmatched.join(", ")}
      </span>
    );
  }
  return row.isMinor === false ? "Adult" : null;
}
