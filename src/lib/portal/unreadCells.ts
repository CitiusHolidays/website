import { columnLetters, type SheetReading } from "./sheetReading";

interface SheetPerson {
  fullName?: string;
  sourceRowNumber?: number;
  sourceSheet?: string;
}

/** The cells an import left out, as lines of its result: where each stands, what it says and whose it is. */
export function unreadCellRows(reading: SheetReading | undefined, people: readonly SheetPerson[]) {
  const labels = new Map(reading?.fields.map(({ id, label }) => [id, label]));
  const names = new Map(
    people.map((person) => [`${person.sourceSheet}|${person.sourceRowNumber}`, person.fullName])
  );
  return (reading?.unread ?? []).map(({ field, row, sheet, text }) => {
    const column = reading?.tabs
      .find(({ name }) => name === sheet)
      ?.columns.find((one) => one.field === field);
    const place = column ? `Column ${columnLetters(column.index)}, ` : "";
    return {
      disposition: "warning" as const,
      message: `${place}${labels.get(field) ?? field}: “${text}” was not understood, so it is not saved.`,
      rowNumber: row,
      travellerName: names.get(`${sheet}|${row}`) ?? "",
    };
  });
}
