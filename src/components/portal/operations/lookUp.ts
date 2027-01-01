import { hasOwnKey } from "@/lib/runtimeValues";

/** What a table has for a key that comes from outside, such as an address or a stored status. */
export const lookUp = <Table extends object>(
  table: Table,
  key: string
): Table[keyof Table] | undefined => (hasOwnKey(table, key) ? table[key] : undefined);
