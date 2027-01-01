import type { Doc } from "../../_generated/dataModel";
import { isVisaSettled } from "../figureLists";
import type { TRAVELLER_FIELDS_NOT_ON_PASSPORT } from "../tripPassportTables";

type Field = (typeof TRAVELLER_FIELDS_NOT_ON_PASSPORT)[number];

/** Whether somebody chose this kind of room. One made from a passport has "Twin" as a guess. */
export const isRoomTypeConfirmed = (traveller: Pick<Doc<"travellers">, "notRecordedFields">) =>
  !traveller.notRecordedFields?.includes("roomType");

/**
 * Whether a visa is still missing that somebody said is needed. A traveller made from a passport has
 * "needed" as a guess, which is no reason to remind anybody; once staff move the visa on, it is.
 */
export const isVisaMissing = (
  traveller: Pick<Doc<"travellers">, "notRecordedFields" | "visaStatus">
) =>
  !(
    isVisaSettled(traveller.visaStatus) ||
    (traveller.visaStatus === "Not Started" &&
      traveller.notRecordedFields?.includes("visaRequired"))
  );

/** The fields of a traveller nobody has recorded (ADR 0023), less the ones this edit sets. */
export function stillNotRecorded(
  traveller: Pick<Doc<"travellers">, "notRecordedFields">,
  edit: Partial<Pick<Doc<"travellers">, Field>>
) {
  const left = traveller.notRecordedFields?.filter((field) => edit[field] === undefined);
  return left?.length ? left : undefined;
}
