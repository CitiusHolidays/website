/**
 * Suggests which existing traveller on a Job Card a scanned passport name belongs to. A
 * suggestion is only made when exactly one traveller clears the threshold; staff always confirm.
 */

export interface MatchableTraveller<Id> {
  fullName: string;
  givenName?: string;
  id: Id;
  surname?: string;
}

export const PASSPORT_NAME_MATCH_THRESHOLD = 0.75;
const NEAR_TOKEN_WEIGHT = 0.75;
const NEAR_TOKEN_MIN_LENGTH = 5;
const COMBINING_MARKS = /\p{M}/gu;
const NON_LETTER = /[^A-Z]+/g;

export function nameTokens(...parts: Array<string | undefined>) {
  const tokens = new Set<string>();
  for (const part of parts) {
    for (const token of (part ?? "")
      .normalize("NFKD")
      .replace(COMBINING_MARKS, "")
      .toUpperCase()
      .split(NON_LETTER)) {
      if (token) {
        tokens.add(token);
      }
    }
  }
  return tokens;
}

/** True when two tokens differ by one edit: a misread letter or a common spelling variant. */
function withinOneEdit(left: string, right: string) {
  if (Math.abs(left.length - right.length) > 1) {
    return false;
  }
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < left.length && j < right.length) {
    if (left[i] === right[j]) {
      i += 1;
      j += 1;
      continue;
    }
    edits += 1;
    if (edits > 1) {
      return false;
    }
    if (left.length > right.length) {
      i += 1;
    } else if (right.length > left.length) {
      j += 1;
    } else {
      i += 1;
      j += 1;
    }
  }
  return edits + (left.length - i) + (right.length - j) <= 1;
}

function tokenWeight(token: string, candidates: Set<string>) {
  if (candidates.has(token)) {
    return 1;
  }
  if (token.length < NEAR_TOKEN_MIN_LENGTH) {
    return 0;
  }
  for (const candidate of candidates) {
    if (candidate.length >= NEAR_TOKEN_MIN_LENGTH && withinOneEdit(token, candidate)) {
      return NEAR_TOKEN_WEIGHT;
    }
  }
  return 0;
}

/**
 * Scores 0..1. Containment (shared tokens over the shorter name) carries most of the weight so a
 * CRM name without a middle name still matches; coverage over the longer name breaks ties.
 */
export function passportNameScore(scanned: Set<string>, traveller: Set<string>) {
  if (scanned.size === 0 || traveller.size === 0) {
    return 0;
  }
  let matched = 0;
  for (const token of scanned) {
    matched += tokenWeight(token, traveller);
  }
  const containment = matched / Math.min(scanned.size, traveller.size);
  const coverage = matched / Math.max(scanned.size, traveller.size);
  return Math.min(1, 0.7 * containment + 0.3 * coverage);
}

export function suggestTravellerForPassportName<Id>(
  name: { givenNames: string; surname: string },
  travellers: readonly MatchableTraveller<Id>[]
): Id | null {
  const scanned = nameTokens(name.givenNames, name.surname);
  const above = travellers.filter(
    (traveller) =>
      passportNameScore(
        scanned,
        nameTokens(traveller.fullName, traveller.givenName, traveller.surname)
      ) >= PASSPORT_NAME_MATCH_THRESHOLD
  );
  return above.length === 1 ? above[0].id : null;
}
