import { canBePassportNumber } from "./passportFields";

const NUMBER_KEY = "passport:";
const keyPart = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** A sheet's key for somebody without a passport number. The birth date is YYYY-MM-DD or empty. */
export const importKeyOfPerson = ({
  contactNo = "",
  dateOfBirth = "",
  fullName,
}: {
  contactNo?: string;
  dateOfBirth?: string;
  fullName: string;
}) => [keyPart(fullName), dateOfBirth, keyPart(contactNo)].filter(Boolean).join("|");

/** The text that stands for a number in a key and is none: "TBA" in "passport:TBA". */
export function textInNumberKey(importKey: string) {
  const text = importKey.startsWith(NUMBER_KEY) ? importKey.slice(NUMBER_KEY.length) : "";
  return text && !canBePassportNumber(text) ? text : undefined;
}
