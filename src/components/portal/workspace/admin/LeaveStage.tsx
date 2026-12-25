import { ShortText } from "@/components/portal/ShortText";
import { type LeaveListRow, leaveStage } from "./leaveViewModel";

/**
 * Where a request stands, in short words. The row opens no drawer, and a finger cannot hover, so a touch
 * screen gets the whole sentence with the approver's whole name.
 */
export function LeaveStage({ row }: { row: LeaveListRow }) {
  const stage = leaveStage(row);
  if (stage.short === stage.full) {
    return stage.full;
  }
  return (
    <>
      <span className="pointer-coarse:hidden">
        <ShortText {...stage} />
      </span>
      <span className="pointer-coarse:inline hidden">{stage.full}</span>
    </>
  );
}
