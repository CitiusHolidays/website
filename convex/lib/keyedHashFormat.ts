/** The use the key of these hashes is derived for, so it is never the encryption key itself. */
export const KEYED_HASH_LABEL = "citius-personal-data-hash-v1";

/**
 * Stands before every keyed value, and alone tells it from one of before. The plain hashes are bare
 * hex, so the two also sort apart.
 */
export const KEYED_HASH_PREFIX = "k1:";

/**
 * In the place of a fingerprint in `importedValues`: staff set this value themselves (`crm/staffValues`).
 * It is a word and no hash. Hashed like an old fingerprint it would be lost, and the next sheet would
 * write over what staff set.
 */
export const SET_BY_STAFF = "staff";

export const isPlainValue = (value: string) =>
  value !== SET_BY_STAFF && !value.includes(KEYED_HASH_PREFIX);
