import { fetchOnIntent, lateCode } from "@/lib/portal/lateCode";

/** What the command palette finds. Its window belongs to the page; this loads after it, ahead of ⌘K. */
export const commandPalette = lateCode(() =>
  import("./commandPaletteResults").then((module) => module.commandPaletteResults)
);
export const searchIntent = fetchOnIntent(commandPalette);

/** The dialog behind "Save view" and the palette's "Save current view". */
export const saveViewDialog = lateCode(() =>
  import("./SaveViewDialog").then((module) => module.default)
);
export const saveViewIntent = fetchOnIntent(saveViewDialog);
export const SAVE_VIEW_FAILURE = "The form for saving a view could not be loaded";
