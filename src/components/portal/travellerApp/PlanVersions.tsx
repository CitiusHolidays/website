"use client";

import type { ReactNode } from "react";
import { PortalViewToggle } from "@/components/portal/PortalViewToggle";
import { Badge } from "@/components/portal/workspace/portalWorkspaceListUi";
import { formatDisplayDate } from "@/lib/formatDate";

/** The two readings of a part that is written first and published after. */
export type PlanReading = "draft" | "published";

const READINGS = [
  { label: "Draft", value: "draft" },
  { label: "Published", value: "published" },
] as const;

/** The badge in the head: what is on screen now. */
export function PlanState({ reading }: { reading: PlanReading | "none" }) {
  if (reading === "none") {
    return <Badge label="Not started" />;
  }
  return reading === "published" ? (
    <Badge label="Published" tone="green" />
  ) : (
    <Badge label="Draft" tone="blue" />
  );
}

/** The switch above the phone. */
export function VersionToggle({
  onChange,
  value,
}: {
  onChange: (reading: PlanReading) => void;
  value: PlanReading;
}) {
  return (
    <PortalViewToggle
      label="Which version the phone shows"
      onChange={onChange}
      options={READINGS}
      value={value}
    />
  );
}

function draftWords(changes: number | null) {
  if (changes === null) {
    return "";
  }
  return changes === 0
    ? "This draft changes nothing yet."
    : `This draft changes ${changes} ${changes === 1 ? "thing" : "things"}.`;
}

/** What travellers read now, and how far the draft is from it. */
export function VersionLine({
  action,
  changes,
  published,
}: {
  /** For example "See what changed". */
  action?: ReactNode;
  /** How many things the draft changes. Null when there is no draft. */
  changes: number | null;
  published: { at: number | string; version: number } | null;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-brand-muted text-sm">
      <p>
        {published ? (
          <>
            Travellers read{" "}
            <span className="font-medium text-brand-dark">version {published.version}</span>,
            published {formatDisplayDate(published.at)}. {draftWords(changes)}
          </>
        ) : (
          "Travellers see nothing here until you publish."
        )}
      </p>
      {action}
    </div>
  );
}
