import { ConvexError } from "convex/values";

const MAX_NAME_CHARACTERS = 200;
const MAX_FILE_NAME_CHARACTERS = 255;
const KEPT_NAME_ENDING = 55;

/** Trimmed text from outside, refused when it is longer than a name ever is. */
export function boundedText(value: string, label: string, longest = MAX_NAME_CHARACTERS) {
  const text = value.trim();
  if (text.length > longest) {
    throw new ConvexError(`${label} can have at most ${longest} characters`);
  }
  return text;
}

/**
 * A file's name as it may be stored. Names are free text and stand outside an upload's byte limit.
 * A long one is shortened in the middle, by whole characters, so that its ending still says what
 * the file is.
 */
export function boundedFileName(fileName: string) {
  const characters = Array.from(fileName.trim());
  return characters.length <= MAX_FILE_NAME_CHARACTERS
    ? characters.join("")
    : [
        ...characters.slice(0, MAX_FILE_NAME_CHARACTERS - KEPT_NAME_ENDING),
        ...characters.slice(-KEPT_NAME_ENDING),
      ].join("");
}
