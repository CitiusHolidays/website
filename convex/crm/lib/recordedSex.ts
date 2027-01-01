const MEN = new Set(["m", "male"]);
const WOMEN = new Set(["f", "female"]);

/** The gender recorded on a traveller, as a passport prints it; null when it says neither. */
export function recordedSex(gender: string | undefined): "F" | "M" | null {
  const word = gender?.trim().toLowerCase() ?? "";
  if (MEN.has(word)) {
    return "M";
  }
  return WOMEN.has(word) ? "F" : null;
}
