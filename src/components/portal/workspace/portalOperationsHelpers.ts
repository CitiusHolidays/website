import type { Key } from "react";
import { formatPassportExpiryLabel, getPassportExpiryInfo } from "@/lib/portal/passportExpiry";
import type { PortalGridAttention } from "@/lib/portal/portalDataGrid";
import { hasOwnKey } from "@/lib/runtimeValues";
import type { PortalJobCardOption } from "./portalViewTypes";

export const HOTEL_ROOMING_TABS = [
  { id: "hotels", label: "Hotels" },
  { id: "rooming", label: "Rooming" },
  { id: "room-count", label: "Room Count" },
] as const;

const ROOM_TYPE_CAPACITY = {
  "Child with Bed": 1,
  Double: 2,
  "Family Room": 4,
  Single: 1,
  Triple: 3,
  Twin: 2,
} satisfies Record<string, number>;

export interface TravelBatchLabelRow {
  travelBatchCode?: string;
  travelBatchReference?: string;
}

export interface PassportExpiryRow extends TravelBatchLabelRow {
  passportExpiryDate?: string;
  travelDate?: string;
  travelStartDate?: string;
}

const PASSPORT_MIME_TYPES_BY_EXTENSION = {
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  pdf: "application/pdf",
  png: "image/png",
  webp: "image/webp",
} satisfies Record<string, string>;

export function travelBatchDisplayLabel(row: TravelBatchLabelRow | null | undefined) {
  return row?.travelBatchReference || row?.travelBatchCode || "-";
}

export function jobCardFilterOptions(jobCards: PortalJobCardOption[] | undefined) {
  return [
    { label: "All job cards", value: "" },
    ...(jobCards || []).map((job) => ({
      label: job.jobCode,
      value: String(job.id),
    })),
  ];
}

/** Adds the filtered Job Card when it is not in the loaded page, so the filter never shows its id. */
export function withSelectedJobCard(
  jobCards: PortalJobCardOption[] | undefined,
  selectedId: string,
  known: Array<{ clientName?: string; id: Key; jobCode: string }> | undefined
) {
  if (!selectedId || jobCards?.some((job) => String(job.id) === selectedId)) {
    return jobCards;
  }
  const match = known?.find((job) => String(job.id) === selectedId);
  return match ? [...(jobCards ?? []), { ...match, id: selectedId }] : jobCards;
}

/** Rooming and Passport list travellers, so Delete there takes the whole traveller. Say so. */
export function deleteTravellerMessage(fullName: string, listed: "passport" | "rooming entry") {
  return `Delete traveller ${fullName}? This removes the traveller and all their records (passport, visa, ticket and rooming), not only the ${listed}. This cannot be undone.`;
}

export function passportRowAttention(row: PassportExpiryRow): PortalGridAttention | undefined {
  const info = getPassportExpiryInfo({
    expiryDate: row.passportExpiryDate,
    travelDate: row.travelStartDate || row.travelDate,
  });
  const { level } = info;
  const repeats = ["passport-expiry"];
  if (level === "expired" || level === "critical") {
    return { label: formatPassportExpiryLabel(info), repeats, tone: "danger" };
  }
  return level === "warning"
    ? { label: formatPassportExpiryLabel(info), repeats, tone: "warning" }
    : undefined;
}

export function inferPassportMimeType(file: File) {
  if (file.type?.trim()) {
    return file.type.trim().toLowerCase();
  }
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  return hasOwnKey(PASSPORT_MIME_TYPES_BY_EXTENSION, extension)
    ? PASSPORT_MIME_TYPES_BY_EXTENSION[extension]
    : "";
}

export function estimateRoomCount(roomType: string, assignments: number) {
  const capacity = hasOwnKey(ROOM_TYPE_CAPACITY, roomType) ? ROOM_TYPE_CAPACITY[roomType] : 1;
  return Math.ceil(assignments / capacity);
}

function normalizeTravelBatchId(travelBatchId: string | undefined | null) {
  return travelBatchId || "";
}

function tourManagerAssignmentKey(jobCardId: Key, travelBatchId: string | undefined | null) {
  return `${String(jobCardId)}:${normalizeTravelBatchId(travelBatchId)}`;
}

export function buildTourManagersByJobAndBatch(
  assignments: Array<{ jobCardId?: Key; name: string; travelBatchId?: string }> | undefined
) {
  const byKey = new Map<string, string[]>();
  for (const manager of assignments || []) {
    if (!manager.jobCardId) {
      continue;
    }
    const key = tourManagerAssignmentKey(manager.jobCardId, manager.travelBatchId);
    const current = byKey.get(key) || [];
    current.push(manager.name);
    byKey.set(key, current);
  }
  return byKey;
}

export function getAssignedTourManagerNames(
  row: { jobCardId?: Key; travelBatchId?: string },
  byKey: Map<string, string[]>
) {
  if (!row.jobCardId) {
    return "Unassigned";
  }
  const batchNames = byKey.get(tourManagerAssignmentKey(row.jobCardId, row.travelBatchId));
  if (batchNames?.length) {
    return batchNames.join(", ");
  }
  const fallbackNames = byKey.get(tourManagerAssignmentKey(row.jobCardId, ""));
  if (fallbackNames?.length) {
    return fallbackNames.join(", ");
  }
  return "Unassigned";
}
