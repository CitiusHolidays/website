/**
 * What goes wrong with words when somebody has their text twice as large: a word of a heading that is
 * parted without a hyphen, and a heading or a price that runs out of its box, or out of the window.
 *
 * `findLargeTextFaults` is sent to the browser as text, so it can call nothing outside itself.
 */
export function findLargeTextFaults(): string[] {
  const ROUNDING = 1.5;
  const WORD = /[\p{L}\p{M}\p{N}₹.,\u00AD]+/gu;
  const PRICE = /₹\s?\d/;
  const range = document.createRange();
  const faults = new Set<string>();
  const width = document.documentElement.clientWidth;

  /** The places where a word goes on to the next line, by its letters. */
  const partings = (node: Text, from: number, to: number) => {
    const places: number[] = [];
    let before: number | null = null;
    for (let at = from; at < to; at += 1) {
      range.setStart(node, at);
      range.setEnd(node, at + 1);
      const top = [...range.getClientRects()].findLast((box) => box.width > 0)?.top;
      if (top !== undefined) {
        if (before !== null && top - before > 2) {
          places.push(at);
        }
        before = top;
      }
    }
    return places.join();
  };
  /**
   * Whether a parted word has a hyphen: one written in the word, or the browser's own. A browser without
   * a dictionary, as the one of these checks, draws none of its own, so the page's side is looked at: the
   * language, `hyphens: auto`, and a word long enough for it.
   */
  const hasHyphen = (part: Element, word: string) => {
    const style = getComputedStyle(part);
    const shortest = Number.parseInt(style.getPropertyValue("hyphenate-limit-chars"), 10) || 5;
    return (
      word.includes("\u00AD") ||
      (style.hyphens === "auto" &&
        Boolean(part.closest("[lang]")?.getAttribute("lang")) &&
        word.length >= shortest)
    );
  };
  /** How far a word runs out of the box it stands on, the box that cuts it off, or the window. */
  const runsOut = (part: Element, box: DOMRect) => {
    for (
      let each: Element | null = part;
      each && each !== document.body;
      each = each.parentElement
    ) {
      const { backgroundColor, display, overflowX } = getComputedStyle(each);
      const frame = each.getBoundingClientRect();
      if (overflowX === "auto" || overflowX === "scroll" || frame.width <= 1) {
        return 0;
      }
      const isBox = backgroundColor !== "rgba(0, 0, 0, 0)" || overflowX !== "visible";
      if (isBox && display !== "inline" && box.right > frame.right + ROUNDING) {
        return box.right - frame.right;
      }
    }
    return box.right > width + ROUNDING ? box.right - width : 0;
  };

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const part = node.parentElement;
    const isHeading = Boolean(part?.closest("h1, h2, h3, h4"));
    if (
      !(part && node instanceof Text && (isHeading || PRICE.test(node.data))) ||
      part.closest("[aria-hidden=true], [inert], script, style") ||
      !part.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    ) {
      continue;
    }
    for (const { 0: word, index } of node.data.matchAll(WORD)) {
      range.setStart(node, index);
      range.setEnd(node, index + word.length);
      const box = range.getBoundingClientRect();
      const name = `${part.tagName.toLowerCase()} "${word}"`;
      if (box.width <= 1 || box.height <= 1) {
        continue;
      }
      const isParted = partings(node, index, index + word.length) !== "";
      if (isParted && !hasHyphen(part, word)) {
        faults.add(`${name} is parted without a hyphen`);
      }
      const out = Math.round(runsOut(part, box));
      if (out > 0) {
        faults.add(`${name} runs ${out} pixels out of its box`);
      }
    }
  }
  return [...faults];
}
