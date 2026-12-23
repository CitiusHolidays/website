import { act } from "react";

/** Draws the table and the phone cards together, as the page does for paper, for a test that reads both. */
export function drawBothRowLayouts() {
  return act(async () => window.dispatchEvent(new window.Event("beforeprint")));
}
