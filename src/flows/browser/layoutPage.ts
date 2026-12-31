/**
 * Runs inside Blood, on a page that holds only the app's style sheet: draws one kept screen and says
 * which of its buttons, links and fields a person could not press, because something lies over them.
 */
export interface LayoutAnswer {
  checked: number;
  covered: string[];
  /** Words that the edge of the window cuts off, in nothing that scrolls. */
  cut: string[];
  /** How many pixels the page is wider than its window. */
  over: number;
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: it is sent to Blood as text, so it can call nothing outside itself.
export function measureScreen(html: string): LayoutAnswer {
  const PRESSABLE =
    "button:not(:disabled), a[href], input:not([type=hidden], [type=file], :disabled), select:not(:disabled), textarea:not(:disabled), [role=menuitem], [role=option], [role=tab]";
  // The app measures the bar at the foot of a phone and lifts its short messages above it.
  const OUT_OF_REACH = "[inert], [aria-hidden=true], [aria-disabled=true], [data-sonner-toast]";
  document.body.outerHTML = html;
  window.scrollTo(0, 0);
  // The app measures its tables and lets a wide one scroll (SelectableDataTableFrame.tsx). A drawing of
  // its markup has nothing that measures, so that one step is done here.
  for (const frame of document.querySelectorAll<HTMLElement>(".overflow-clip")) {
    if (frame.querySelector(":scope > table") && frame.scrollWidth > frame.clientWidth + 1) {
      frame.classList.replace("overflow-clip", "overflow-x-auto");
      frame.setAttribute("data-wide", "true");
    }
  }

  // Where a pop-up opens is worked out live, from measurements that a flow has none of. It stands in the
  // corner here, at once and not by the app's slide, and bell.spec.ts opens one in a real browser.
  for (const popup of document.querySelectorAll<HTMLElement>(
    '[role=presentation][style*="--anchor-width"]'
  )) {
    popup.style.transition = "none";
    popup.style.transform = "none";
    popup.style.top = "8px";
    popup.style.left = "8px";
  }

  const wordsOf = (part: Element) =>
    (
      part.getAttribute("aria-label") ||
      part.textContent ||
      part.getAttribute("placeholder") ||
      part.id
    )
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 60);
  const describe = (part: Element | null) =>
    part
      ? `${part.tagName.toLowerCase()} "${wordsOf(part)}" (${(part.getAttribute("class") ?? "").slice(0, 80)})`
      : "nothing, it is outside the window";
  /** The part itself, its label, or, for a row that opens as a whole, anything else in the row. */
  const reaches = (hit: Element | null, part: HTMLElement) => {
    if (!hit) {
      return false;
    }
    const label = hit.closest("label");
    const row = part.matches("[data-record-opener]")
      ? (part.closest("tr, li, article, [role=row]") ?? part.offsetParent)
      : null;
    return (
      part.contains(hit) ||
      (label !== null && (label.contains(part) || label.control === part)) ||
      (row?.contains(hit) ?? false)
    );
  };
  const shown = (selector: string) =>
    [...document.querySelectorAll(selector)].filter((part) =>
      part.checkVisibility({ visibilityProperty: true })
    );
  // An open menu lies over a window, and a window or a record over the page. Only what is on top has
  // to be within reach.
  const menus = shown("[role=menu], [role=listbox]");
  const windows = menus.length > 0 ? menus : shown("[role=dialog], [role=alertdialog]").slice(-1);
  const cut: string[] = [];
  // The shell clips what is too wide, so the page itself never grows and its width proves nothing.
  const isHeld = (part: Element) => {
    for (
      let holder: Element | null = part;
      holder && !holder.matches("body, .portal-shell");
      holder = holder.parentElement
    ) {
      if (getComputedStyle(holder).overflowX !== "visible") {
        return true;
      }
    }
    return false;
  };
  // The test accounts' own codes, such as Q-E2E-INCOMPLETE-HANDOFF, are far longer than a real Q-0001.
  const isMadeUpCode = (text: string) => text.includes("-E2E-");
  const words = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let text = words.nextNode(); text; text = words.nextNode()) {
    const part = text.parentElement;
    if (!(part && text.nodeValue?.trim()) || isMadeUpCode(text.nodeValue)) {
      continue;
    }
    const box = part.getBoundingClientRect();
    const isOutside = box.right > document.documentElement.clientWidth + 1 || box.left < -1;
    if (
      isOutside &&
      box.width >= 2 &&
      part.checkVisibility({ visibilityProperty: true }) &&
      !part.closest(OUT_OF_REACH) &&
      !isHeld(part)
    ) {
      cut.push(`${describe(part)} runs past the edge of the window`);
    }
  }
  /** The boxes around a part that a person cannot scroll, and where they stand in that direction. */
  const unscrollable = (part: Element) => {
    const boxes: { box: Element; left: number | null; top: number | null }[] = [];
    for (let box = part.parentElement; box; box = box.parentElement) {
      const { overflowX, overflowY } = getComputedStyle(box);
      if (overflowX === "hidden" || overflowY === "hidden") {
        boxes.push({
          box,
          left: overflowX === "hidden" ? box.scrollLeft : null,
          top: overflowY === "hidden" ? box.scrollTop : null,
        });
      }
    }
    return boxes;
  };
  const covered: string[] = [];
  let checked = 0;
  for (const part of document.querySelectorAll<HTMLElement>(PRESSABLE)) {
    const isShown = part.checkVisibility({ visibilityProperty: true });
    const size = part.getBoundingClientRect();
    if (
      !isShown ||
      part.closest(OUT_OF_REACH) ||
      (windows.length > 0 && !windows.some((each) => each.contains(part))) ||
      size.width < 2 ||
      size.height < 2 ||
      getComputedStyle(part).pointerEvents === "none"
    ) {
      continue;
    }
    checked += 1;
    let over: Element | null = null;
    // As a person would: where it is, and otherwise after scrolling it to another place. Code can also
    // scroll a box that hides what is too much for it, and a person cannot, so those go back.
    const fixedBoxes = unscrollable(part);
    const isReached = (["nearest", "center", "end", "start"] as const).some((block) => {
      part.scrollIntoView({ behavior: "instant", block, inline: block });
      for (const { box: held, left, top } of fixedBoxes) {
        held.scrollTo({
          behavior: "instant",
          left: left ?? held.scrollLeft,
          top: top ?? held.scrollTop,
        });
      }
      const [box] = part.getClientRects();
      over = box
        ? document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
        : null;
      return reaches(over, part);
    });
    if (!isReached) {
      covered.push(`"${wordsOf(part)}" lies under ${describe(over)}`);
    }
  }
  const { clientWidth, scrollWidth } = document.documentElement;
  return {
    checked,
    covered,
    cut,
    over: Math.max(scrollWidth, document.body.scrollWidth) - clientWidth,
  };
}
