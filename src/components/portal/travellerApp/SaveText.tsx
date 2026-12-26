"use client";

import { formatDisplayDate, formatDisplayDateTime } from "@/lib/formatDate";

/** How far a part's last change has come. A failed or offline save keeps what was typed on screen. */
export type SaveState =
  | { at: number; kind: "saved" }
  /** Two versions wait for a choice. The notice that has them is read out, so this is not. */
  | { kind: "choice" }
  | { kind: "failed"; reason?: string }
  | { kind: "offline" }
  | { kind: "saving" }
  | { kind: "unsaved" };

function savedAt(at: number) {
  const [day, time] = formatDisplayDateTime(at).split(", ");
  return time && day === formatDisplayDate(new Date()) ? time : formatDisplayDateTime(at);
}

function saveWords(save: SaveState) {
  switch (save.kind) {
    case "saved":
      return `Saved ${savedAt(save.at)}`;
    case "choice":
      return "Not saved until you choose a version";
    case "failed":
      return save.reason ?? "Not saved. Try again.";
    case "offline":
      return "You are offline. Your changes are kept here and not saved yet.";
    case "saving":
      return "Saving…";
    default:
      return "Not saved yet";
  }
}

/** The last save, in the part's head. Only a save that did not work is read out. */
export function SaveText({ save }: { save: SaveState }) {
  const troubled = save.kind === "failed" || save.kind === "offline";
  return (
    <span
      aria-live={troubled ? "polite" : "off"}
      className={`tabular-nums ${troubled || save.kind === "choice" ? "text-portal-attention" : ""}`}
    >
      {saveWords(save)}
    </span>
  );
}
