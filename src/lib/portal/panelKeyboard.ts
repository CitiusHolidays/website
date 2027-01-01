const INSET = "--portal-panel-keyboard";
const PANEL = ".portal-record-drawer";
/** Less than this is the browser's own bars, not a keyboard. */
const KEYBOARD_MIN_HEIGHT = 120;
let panels = 0;
let shownInset = 0;

/** How much of the page's bottom the on-screen keyboard covers. A pinch zoom covers nothing. */
export function keyboardInset(viewport: VisualViewport, pageHeight: number) {
  if (viewport.scale > 1.01) {
    return 0;
  }
  const covered = Math.round(pageHeight - viewport.height - viewport.offsetTop);
  return covered >= KEYBOARD_MIN_HEIGHT ? covered : 0;
}

function follow() {
  const viewport = window.visualViewport;
  const inset = viewport ? keyboardInset(viewport, window.innerHeight) : 0;
  if (inset === shownInset) {
    return;
  }
  shownInset = inset;
  document.documentElement.style.setProperty(INSET, `${inset}px`);
  const field = document.activeElement;
  // The panel just became shorter, so the field in use may be below its new end.
  if (inset > 0 && field?.closest(PANEL)) {
    field.scrollIntoView({ block: "nearest" });
  }
}

/**
 * Safari and Chrome lay a phone's keyboard over the page and shrink only the visible area, so a panel
 * as tall as the page would have its Save button under it. This ends the panel where the keyboard starts.
 */
export function keepAboveKeyboard() {
  const viewport = window.visualViewport;
  if (!viewport) {
    return () => undefined;
  }
  panels += 1;
  if (panels === 1) {
    viewport.addEventListener("resize", follow);
    viewport.addEventListener("scroll", follow);
    follow();
  }
  return () => {
    panels -= 1;
    if (panels === 0) {
      viewport.removeEventListener("resize", follow);
      viewport.removeEventListener("scroll", follow);
      document.documentElement.style.removeProperty(INSET);
      shownInset = 0;
    }
  };
}
