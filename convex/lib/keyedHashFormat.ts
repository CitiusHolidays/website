/** The use the key of these hashes is derived for, so it is never the encryption key itself. */
export const KEYED_HASH_LABEL = "citius-personal-data-hash-v1";

/**
 * Stands before every keyed value, and alone tells it from one of before. The plain hashes are bare
 * hex, so the two also sort apart.
 */
export const KEYED_HASH_PREFIX = "k1:";

export const isPlainValue = (value: string) => !value.includes(KEYED_HASH_PREFIX);
