import { ConvexError } from "convex/values";

const MAX_NAME_CHARACTERS = 200;
const MAX_FILE_NAME_CHARACTERS = 255;
const KEPT_NAME_ENDING = 55;

/**
 * Trimmed text from outside, refused when it is longer than a name ever is. What is `saved` already
 * may come back as it is, however long, so that an old long name never blocks a save.
 */
export function boundedText(value: string, label: string, saved?: string) {
  const text = value.trim();
  if (text.length > MAX_NAME_CHARACTERS && text !== saved?.trim()) {
    throw new ConvexError(`${label} can have at most ${MAX_NAME_CHARACTERS} characters`);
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
