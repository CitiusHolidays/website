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

/** The page itself takes the focus when it has no list. */
function pageItself() {
  const page = document.querySelector<HTMLElement>("main");
  page?.setAttribute("tabindex", "-1");
  return page;
}

/** What opened the panel, the same control on a page drawn afresh, the next step of To do, or the list. */
export function focusAfterPanel() {
  const again = opener && controlsReading(opener.words).at(Math.max(opener.index, 0));
  return openerOfPanel() ?? again ?? stepLeft() ?? lineInView() ?? pageItself();
}
