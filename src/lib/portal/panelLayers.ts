/**
 * What lies in the side panel, from the back: the open record, then the forms over it. A form is
 * mounted outside the record it was opened from, so the two learn of each other here.
 */

let recordNoun = "";
let panels = 0;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

export function subscribePanelLayers(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** What the open record is called, for example "query". Empty while no record is open. */
export const shownRecordNoun = () => recordNoun;

/** Whether a form lies over the record. */
export const panelIsOpen = () => panels > 0;

/** Says that a record is in the panel. Returns the function that takes it back. */
export function showRecordInPanel(noun: string) {
  recordNoun = noun;
  emit();
  return () => {
    recordNoun = "";
    emit();
  };
}

/** Says that a form is in the panel. Returns the function that takes it back. */
export function showPanel() {
  panels += 1;
  emit();
  return () => {
    panels -= 1;
    emit();
  };
}
