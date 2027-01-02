import { nameOf } from "./flowAppPage";
import { placeOfForm } from "./leaveForm";

/**
 * Whether a person who presses Save sees what it says. Without a layout that means: the message has the
 * focus, and it was scrolled to after the press or stands where nothing scrolls, beside the button.
 */
const ABOUT_A_COLLEAGUE = /(?:Someone else|Somebody else|A colleague) /;
/** What scrolls inside a panel. The page of a form that stands on one scrolls as a whole. */
const SCROLLS =
  'main, [class*="overflow-y-auto"], [class*="overflow-auto"], .ops-form, .ops-form-fields, .ops-split, .ops-side, .ops-panel-body, .ops-panel-scroll';
/** Stays in view at the end of a panel whose form scrolls. */
const STAYS = '[data-foot-bar="true"]';

/**
 * The stand-in browser keeps a list that was closed, and it takes the focus back when the page is next
 * drawn: in the two forms of a passport, where the last thing chosen is a list. Seen in Chromium instead.
 */
const isWithAList = () => document.activeElement?.getAttribute("role") === "combobox";

let scrolledTo: WeakSet<Element> | null = null;
function noteScrolls() {
  const seen = new WeakSet<Element>();
  if (!scrolledTo) {
    const own = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function scrollIntoView(...how) {
      scrolledTo?.add(this);
      own?.apply(this, how);
    };
    // A browser scrolls to what gets the focus, unless it is told not to.
    const { focus } = HTMLElement.prototype;
    HTMLElement.prototype.focus = function focusAndScroll(how) {
      if (!how?.preventScroll) {
        scrolledTo?.add(this);
      }
      focus.call(this, how);
    };
  }
  scrolledTo = seen;
  return seen;
}

/** The words that say why nothing was saved: alerts, or a line about a colleague that is no alert. */
function messages() {
  const place = placeOfForm();
  const alerts = [...place.querySelectorAll<HTMLElement>('[role="alert"]')].filter(
    (alert) => nameOf(alert) && !alert.classList.contains("sr-only")
  );
  return alerts.length > 0
    ? alerts
    : [...place.querySelectorAll<HTMLElement>("p, li, div")].filter(
        (one) => ABOUT_A_COLLEAGUE.test(nameOf(one)) && one.children.length === 0
      );
}

export const saysWhy = () => messages().length > 0;

/** Called before the press. What it gives back says afterwards what is out of sight, or nothing. */
export function watchSight() {
  const seen = noteScrolls();
  return () => {
    const said = messages();
    const inSight = said.some((message) => {
      const scroller = message.closest(SCROLLS);
      const isBeside = message.closest(STAYS) || !(scroller && placeOfForm().contains(scroller));
      const hasFocus = message.contains(document.activeElement);
      return hasFocus ? isBeside || seen.has(message) : isBeside && isWithAList();
    });
    return said.length === 0 || inSight
      ? ""
      : `The message is out of sight or without the focus: ${said.map(nameOf).join(" | ").slice(0, 200)}`;
  };
}
