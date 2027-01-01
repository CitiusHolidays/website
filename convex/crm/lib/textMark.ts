/** The largest prime below 2^31: products with 31 stay whole numbers. */
const MARK_MODULUS = 2_147_483_647;

/** A short mark that is the same for the same text. It shows a change; it keeps nothing secret. */
export function textMark(text: string) {
  let mark = 7;
  for (const character of text) {
    mark = (mark * 31 + (character.codePointAt(0) ?? 0)) % MARK_MODULUS;
  }
  return mark.toString(36);
}
