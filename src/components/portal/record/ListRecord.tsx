"use client";

import type { ReactNode } from "react";
import {
  type RecordAction,
  RecordBody,
  type RecordChip,
  RecordHeader,
  RecordLoading,
  type RecordMenuAction,
  RecordMissing,
  RecordTitle,
} from "./RecordDocument";
import { type RecordFact, RecordSection } from "./RecordSection";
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

/** A record that is its row's facts in groups, with the row's own actions. */
export function FactsRecord({
  actions = [],
  area,
  children,
  chips,
  code,
  main,
  noun,
  sections,
  state,
  title,
}: {
  actions?: RecordMenuAction[];
  area: string;
  children?: ReactNode;
  chips: { id: string; label?: string }[];
  code: string;
  main?: RecordAction | null;
  noun: string;
  sections: { facts: RecordFact[]; title: string }[];
  state?: ReactNode;
  title: string;
}) {
  const shownChips = chips.flatMap(({ id, label }): RecordChip[] => (label ? [{ id, label }] : []));
  return (
    <>
      <RecordHeader
        actions={actions}
        area={area}
        code={code}
        main={main}
        noun={noun}
        state={state}
      />
      <RecordBody>
        <RecordTitle chips={shownChips} title={title} />
        <div className="mt-6">
          {sections.map(({ facts, title: heading }) =>
            facts.length > 0 ? <RecordSection facts={facts} key={heading} title={heading} /> : null
          )}
          {children}
        </div>
      </RecordBody>
    </>
  );
}
