import { openerOfPanel } from "./operationsAddress";

/**
 * Where the focus goes when the last panel closes. The button that opened it may be gone by then: its
 * page was drawn afresh, as it is when typed words are dropped, or a save took it away.
 */
let opener: { index: number; section: string; words: string } | null = null;

const isShown = (element: HTMLElement) => element.getClientRects().length > 0;
const wordsOf = (element: HTMLElement) =>
  `${element.getAttribute("aria-label") ?? ""} ${element.textContent}`;
const shownIn = (place: ParentNode, selector: string) =>
  [...place.querySelectorAll<HTMLElement>(selector)].filter(isShown);
/** The controls of the page that read the same, such as two people of one name. */
const controlsReading = (words: string) =>
  shownIn(document, "main :is(a, button)").filter((control) => wordsOf(control) === words);

/** Notes what opened the panel, while it is still on the page. */
export function rememberOpener() {
  const element = openerOfPanel();
  if (element) {
    const words = wordsOf(element);
    opener = {
      index: controlsReading(words).indexOf(element),
      section: element.closest("main section[aria-label]")?.getAttribute("aria-label") ?? "",
      words,
    };
  }
}

/** The list the panel was opened from, at the first line in view, so that nobody has to start over. */
function lineInView() {
  const section = shownIn(document, "main section[aria-label]").find(
    (one) => one.getAttribute("aria-label") === opener?.section
  );
  const page = section ?? document.querySelector("main");
  const list = page && (shownIn(page, "table").at(0) ?? shownIn(page, "ul").at(0));
  const lines = list ? shownIn(list, "tbody th :is(a, button), li :is(a, button)") : [];
  return lines.find((line) => line.getBoundingClientRect().top >= 0) ?? lines.at(0) ?? null;
}

/** On To do: the first step that is left of the trip. */
const stepLeft = () =>
  // A phone hides the steps while it shows the trips, and a hidden button takes no focus.
  [...document.querySelectorAll<HTMLElement>(".ops-todo-steps button")].find(
    (button) => button.checkVisibility?.() ?? true
  );

/** What opened the panel, the same control on a page drawn afresh, the next step of To do, or the list. */
function placeToGoOn() {
  const again = opener && controlsReading(opener.words).at(Math.max(opener.index, 0));
  return openerOfPanel() ?? again ?? stepLeft() ?? lineInView();
}

/** How long a page that was drawn afresh may take to have its list again. */
const LIST_WITHIN_MS = 3000;
let stopWaiting: () => void = () => undefined;

/** The list can come after the panel has gone. Then the focus goes on to it, unless the person has moved. */
function waitForList(page: HTMLElement) {
  const isWaiting = () => [page, document.body].some((one) => one === document.activeElement);
  const look = () => {
    if (!isWaiting()) {
      stopWaiting();
      return;
    }
    const place = placeToGoOn();
    if (place) {
      stopWaiting();
      place.focus({ preventScroll: true });
    }
  };
  const observer = new MutationObserver(look);
  const timer = setTimeout(() => stopWaiting(), LIST_WITHIN_MS);
  stopWaiting = () => {
    observer.disconnect();
    clearTimeout(timer);
  };
  observer.observe(document.body, { childList: true, subtree: true });
}

/** The page itself takes the focus while it has no list. */
function pageItself() {
  const page = document.querySelector<HTMLElement>("main");
  // The dialog gives the focus to the first stop inside of what is none itself: the search box here.
  page?.setAttribute("tabindex", "0");
  setTimeout(() => page?.setAttribute("tabindex", "-1"), 0);
  return page;
}

/** Where the person goes on once the panel is gone. */
export function focusAfterPanel() {
  stopWaiting();
  const place = placeToGoOn();
  if (place) {
    return place;
  }
  const page = pageItself();
  if (page) {
    waitForList(page);
  }
  return page;
}
