/**
 * A made-up traveller sheet in the shape of a real one: a group, a hotel, a dealer, an email and a
 * few rooms other than Twin, one guest in 87 without a passport, one in 30 without a hub. The names,
 * numbers and addresses are invented.
 */
export const OLD_SHEET_HEADINGS = [
  "Sr No",
  "Group",
  "Dealer",
  "Surname",
  "Given Name",
  "Gender",
  "Date of Birth As per passport",
  "Contact Number",
  "Email Id",
  "Passport Number",
  "Passport Issue date",
  "Passport expiry date",
  "HUB",
  "Hotel",
  "Room",
  "Meal",
  "Remarks",
];

const GROUPS = ["North", "South", "West"];
const HUBS = ["Delhi", "Mumbai", "Chennai"];

const two = (value: number) => String(value).padStart(2, "0");

/** The cells of the guest at this place in the sheet, always the same ones. */
export function oldSheetRow(index: number): string[] {
  const hasPassport = index % 87 !== 5;
  return [
    String(index + 1),
    GROUPS[index % GROUPS.length],
    `Synthetic Traders ${index % 40}`,
    `Family${String.fromCharCode(65 + (index % 26))}${index}`,
    `Guest${index}`,
    index % 2 ? "Male" : "Female",
    hasPassport ? `${two((index % 27) + 1)}-Mar-${1960 + (index % 40)}` : "",
    String(9_000_000_000 + index),
    `guest${index}@example.test`,
    hasPassport ? `T${1_000_000 + index}` : "",
    hasPassport ? "01-Feb-2020" : "",
    hasPassport ? "31-Jan-2030" : "",
    index % 30 === 7 ? "" : HUBS[index % HUBS.length],
    index % 2 ? "Synthetic Palace" : "Synthetic Bay",
    index % 50 === 9 ? "Single" : "Twin",
    index % 4 === 0 ? "Non-Veg" : "Veg",
    index % 25 === 3 ? "Window seat" : "",
  ];
}

export const oldSheet = (count: number) =>
  Array.from({ length: count }, (_, at) => oldSheetRow(at));
