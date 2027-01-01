"use client";

import type { ReactNode } from "react";
import { RecordLoading, RecordMissing } from "./RecordDocument";
import type { RecordWorkspace } from "./recordTypes";
import { useSteadyRow } from "./useRecordRow";

/** Holds the record back until its row is known, and says so when it is gone or closed to this person. */
export function RecordGate<Row>({
  area,
  children,
  noun,
  readable,
  row,
  workspace,
}: {
  area: string;
  children: (row: Row) => ReactNode;
  noun: string;
  /** This person may read such records. */
  readable: boolean;
  /** Undefined while it loads; null when there is none. */
  row: Row | null | undefined;
  workspace: Pick<RecordWorkspace, "canFetch">;
}) {
  const steady = useSteadyRow(row);
  if (steady === null || (workspace.canFetch && !readable)) {
    return <RecordMissing area={area} noun={noun} />;
  }
  return steady && workspace.canFetch ? (
    children(steady)
  ) : (
    <RecordLoading area={area} noun={noun} />
  );
}
