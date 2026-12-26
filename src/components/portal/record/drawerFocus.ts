import { type KeyboardEvent as ReactKeyboardEvent, type RefObject, useEffect } from "react";

const TAB_STOP_SELECTOR =
  'a[href], button, input, select, textarea, summary, [tabindex], [contenteditable="true"]';

function isTabStop(element: HTMLElement) {
  return (
    element.tabIndex >= 0 &&
    !element.matches(":disabled, [data-base-ui-focus-guard]") &&
    !element.closest("[inert]") &&
    element.getClientRects().length > 0 &&
    getComputedStyle(element).visibility !== "hidden"
  );
}

/** Tab from the drawer itself goes to its first control, and Tab goes round inside it. */
export function loopTab(event: ReactKeyboardEvent<HTMLElement>) {
  const { currentTarget: drawer, target } = event;
  // Menus opened from the drawer are drawn elsewhere on the page and handle their own keys.
  if (event.key !== "Tab" || !(target instanceof Node && drawer.contains(target))) {
    return;
  }
  const stops = [...drawer.querySelectorAll<HTMLElement>(TAB_STOP_SELECTOR)].filter(isTabStop);
  const first = stops.at(0);
  const last = stops.at(-1);
  const leavesForward = !event.shiftKey && (target === last || target === drawer);
  const leavesBack = event.shiftKey && (target === first || target === drawer);
  if (leavesForward || leavesBack) {
    event.preventDefault();
    (event.shiftKey ? last : first)?.focus();
  }
}

/**
 * Beside the list, Tab passes over what the drawer covers: focus there would not be seen, and Enter
 * would act on another record. After the last control in view, Tab goes on into the drawer.
 */
export function useSkipCoveredStops(drawerRef: RefObject<HTMLElement | null>, active: boolean) {
  useEffect(() => {
    if (!active) {
      return;
    }
    let step: -1 | 0 | 1 = 0;
    const noteStep = (event: KeyboardEvent) => {
      const forward = event.shiftKey ? -1 : 1;
      step = event.type === "keydown" && event.key === "Tab" ? forward : 0;
    };
    const passOver = ({ target }: FocusEvent) => {
      const drawer = drawerRef.current;
      const page = document.querySelector("main");
      if (!(step && drawer && target instanceof HTMLElement && page?.contains(target))) {
        return;
      }
      const edge = drawer.getBoundingClientRect().left;
      const covered = (element: HTMLElement) => element.getBoundingClientRect().left >= edge;
      if (!covered(target)) {
        return;
      }
      const controls = [...document.querySelectorAll<HTMLElement>(TAB_STOP_SELECTOR)];
      const from = controls.indexOf(target);
      const onward = step > 0 ? controls.slice(from + 1) : controls.slice(0, from).reverse();
      const next = onward.find(
        (control) => (step < 0 || page.contains(control)) && isTabStop(control) && !covered(control)
      );
      (next ?? drawer).focus();
    };
    document.addEventListener("keydown", noteStep, true);
    document.addEventListener("keyup", noteStep, true);
    document.addEventListener("focusin", passOver);
    return () => {
      document.removeEventListener("keydown", noteStep, true);
      document.removeEventListener("keyup", noteStep, true);
      document.removeEventListener("focusin", passOver);
    };
  }, [active, drawerRef]);
}
