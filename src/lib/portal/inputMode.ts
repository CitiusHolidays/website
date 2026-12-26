type InputMode = "key" | "pointer";

/**
 * Writes what the person used last on the root element, as data-portal-input. globals.css reads it, so
 * nothing plays on a keyboard action and no component has to ask. Returns the clean-up.
 */
export function trackPortalInputMode(): () => void {
  const { dataset } = document.documentElement;
  const set = (mode: InputMode) => {
    if (dataset.portalInput !== mode) {
      dataset.portalInput = mode;
    }
  };
  const onKey = () => set("key");
  const onPointer = () => set("pointer");
  // Capture: the flag is up before the key or press opens or closes anything.
  document.addEventListener("keydown", onKey, true);
  document.addEventListener("pointerdown", onPointer, true);
  return () => {
    document.removeEventListener("keydown", onKey, true);
    document.removeEventListener("pointerdown", onPointer, true);
    document.documentElement.removeAttribute("data-portal-input");
  };
}

/** Whether the last thing the person used was the keyboard. */
export const usedKeyboardLast = () => document.documentElement.dataset.portalInput === "key";
