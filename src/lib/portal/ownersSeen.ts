/** The forms that give a record one owner, and the field of its row that names who that is now. */
const OWNER_FIELDS = {
  assignContracting: "contractingOwnerId",
  assignContractingOwner: "contractingOwnerId",
  assignOperationsOwner: "operationsOwnerId",
  assignQueryTicketing: "ticketingOwnerId",
  assignTicketingOwner: "ticketingOwnerId",
} as const;
type OwnerField = (typeof OWNER_FIELDS)[keyof typeof OWNER_FIELDS];
type Row = { id: string } & Partial<Record<OwnerField, string | null>>;

/** What the form holds of it, or nothing for a form that gives no owner. */
interface OwnersSeen {
  _owners?: Record<string, string>;
}

const fieldOf = (modal: string): OwnerField | undefined =>
  Object.entries(OWNER_FIELDS).find(([name]) => name === modal)?.[1];

/**
 * Whom each of these records had as its owner, for the server to compare when the form is saved. The
 * form itself starts blank, so this is all it knows of a colleague who chose somebody meanwhile. `known`
 * is what it saw before, which stays.
 */
export function ownersSeen(
  modal: string,
  rows: readonly (Row | undefined)[],
  known: Readonly<Record<string, string>> = {}
): OwnersSeen {
  const field = fieldOf(modal);
  if (!field) {
    return {};
  }
  const seen = rows.flatMap((row) => (row ? [[row.id, row[field] ?? ""]] : []));
  return { _owners: { ...Object.fromEntries(seen), ...known } };
}

/** For another record chosen in the same form: what was told of the one before says nothing of it. */
export function ownerOfChosen(
  modal: string,
  row: Row | undefined,
  known?: Readonly<Record<string, string>>
) {
  return fieldOf(modal) ? { ...ownersSeen(modal, [row], known), _saved: {} } : {};
}
