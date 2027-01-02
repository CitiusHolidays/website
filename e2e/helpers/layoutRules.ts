/**
 * What a person would call broken about a page as it is drawn, from its top to its foot: something
 * wider than the screen, words cut off, on top of words or not to be seen at all, a button under
 * something else or too small for a thumb.
 *
 * `findLayoutFaults` is sent to the browser as text, so it can call nothing outside itself. It needs
 * only a drawn document: a real page here, or a drawing of one in the layout check of the CRM flows.
 */
export interface LayoutFault {
  /** The words of the part, with every figure as 0. With the rule it names the fault. */
  part: string;
  rule: "covered" | "cut off" | "outside" | "overlap" | "small target" | "too wide" | "unseen";
  /** What it looks like, for the person who mends it. */
  what: string;
}

export interface LayoutRuleOptions {
  /** Targets are measured for a thumb. */
  isPhone: boolean;
  /**
   * Leaves out what the layout check of the CRM flows measures itself: covered parts and a page that
   * scrolls sideways.
   */
  isSecondLook?: boolean;
  /** What a drawing cannot put in its true place, so it proves nothing about the parts around it. */
  placedLive?: string;
  /** The smallest side of a target, in CSS pixels. */
  smallestTarget: number;
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: it is sent to the browser as text, so it can call nothing outside itself.
export function findLayoutFaults({
  isPhone,
  isSecondLook = false,
  placedLive = ":not(*)",
  smallestTarget,
}: LayoutRuleOptions): LayoutFault[] {
  const PRESSABLE =
    "button, a[href], input:not([type=hidden], [type=file]), select, textarea, summary, [role=button], [role=menuitem], [role=option], [role=tab], [role=switch], [role=checkbox], [role=radio]";
  /** Words that have to be read whole. A cell or a line of prose may end in an ellipsis. */
  const READ_WHOLE =
    "button, [role=button], [role=tab], [role=menuitem], nav a, label, legend, h1, h2, h3, h4, th";
  const OUT_OF_REACH =
    "[inert], [aria-hidden=true], [aria-disabled=true], :disabled, [data-sonner-toast]";
  const ROUNDING = 1.5;
  const width = document.documentElement.clientWidth;
  const height = window.innerHeight;
  const start = { x: window.scrollX, y: window.scrollY };
  const faults = new Map<string, LayoutFault>();
  const wordsOf = (part: Element) =>
    (
      part.getAttribute("aria-label") ||
      part.textContent ||
      part.getAttribute("alt") ||
      part.getAttribute("placeholder") ||
      part.getAttribute("name") ||
      part.tagName.toLowerCase()
    )
      .replace(/\s+/g, " ")
      .replace(/\d+/g, "0")
      .trim()
      .slice(0, 60);
  const report = (rule: LayoutFault["rule"], part: Element, what: string) => {
    const name = `${part.tagName.toLowerCase()} "${wordsOf(part)}"`;
    const key = `${rule} ${name}`;
    if (!faults.has(key)) {
      faults.set(key, { part: name, rule, what });
    }
  };
  const styles = new Map<Element, CSSStyleDeclaration>();
  const styleOf = (part: Element) => {
    const style = styles.get(part) ?? getComputedStyle(part);
    styles.set(part, style);
    return style;
  };
  const parentsOf = (part: Element) => {
    const parents: Element[] = [];
    for (let each = part.parentElement; each && each !== document.body; each = each.parentElement) {
      parents.push(each);
    }
    return parents;
  };
  const isDrawn = (part: Element) =>
    part.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const clips = (value: string) => value === "hidden" || value === "clip";
  const scrolls = (value: string) => value === "auto" || value === "scroll";
  /** A box of one pixel holds words for a screen reader. */
  const isForReaders = (part: Element) =>
    [part, ...parentsOf(part)].some((each) => {
      const { height: h, width: w } = each.getBoundingClientRect();
      return (h <= 1 || w <= 1) && clips(styleOf(each).overflowX);
    });

  /** One that waits to be uncovered, as while a button is held, is not on the page yet. */
  const isClippedAway = (part: Element) =>
    [part, ...parentsOf(part)].some((each) => /^inset\(.*\b100%/.test(styleOf(each).clipPath));

  /**
   * Scrolls to a part as a person can. The browser also scrolls a box that clips what is in it, which
   * nobody can do by hand, so such a box goes back to where it was.
   */
  const scrollTo = (part: Element, block: ScrollLogicalPosition) => {
    const fixed = parentsOf(part)
      .filter((each) => clips(styleOf(each).overflowX) || clips(styleOf(each).overflowY))
      .map((each) => ({ each, left: each.scrollLeft, top: each.scrollTop }));
    part.scrollIntoView({ behavior: "instant", block, inline: block });
    for (const { each, left, top } of fixed) {
      const { overflowX, overflowY } = styleOf(each);
      if (clips(overflowX)) {
        each.scrollLeft = left;
      }
      if (clips(overflowY)) {
        each.scrollTop = top;
      }
    }
  };
  /** Stays where it is when the page scrolls, so it is beside the page's own parts only for a moment. */
  const floatsAbove = (part: Element | null): boolean =>
    part !== null &&
    (["fixed", "sticky"].includes(styleOf(part).position) || floatsAbove(part.parentElement));

  interface Line {
    box: DOMRect;
    part: HTMLElement;
    /** Where the line is now, after something was scrolled. */
    placeNow: () => DOMRect;
  }
  const lines: Line[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const part = node.parentElement;
    if (
      !(part && node.nodeValue?.trim()) ||
      part.closest("script, style, noscript, svg, option") ||
      !isDrawn(part) ||
      isForReaders(part) ||
      isClippedAway(part)
    ) {
      continue;
    }
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const [index, box] of [...range.getClientRects()].entries()) {
      if (box.width >= 2 && box.height >= 2) {
        lines.push({ box, part, placeNow: () => range.getClientRects()[index] ?? box });
      }
    }
  }

  // Too wide, and outside.
  const root = document.documentElement;
  // A phone draws a page smaller until its widest part fits, so it need not scroll to be too wide.
  const isClipped = [root, document.body].some((part) => clips(styleOf(part).overflowX));
  const over = root.scrollWidth - width;
  if (over > ROUNDING && !(isClipped || isSecondLook)) {
    report(
      "too wide",
      document.body,
      `The page is ${Math.round(over)} pixels wider than the screen`
    );
  }
  /** It can be scrolled to, or a smaller box cuts it off on purpose. */
  const isHeld = (part: Element) =>
    [part, ...parentsOf(part)].some(
      (each) =>
        scrolls(styleOf(each).overflowX) ||
        (clips(styleOf(each).overflowX) && each.getBoundingClientRect().width < width - ROUNDING)
    ) || part.closest("[aria-hidden=true], [inert]") !== null;
  // One that runs out on both sides fills the screen, as behind a heading.
  for (const part of document.querySelectorAll("img:not([alt='']), video, iframe, table")) {
    const { left, right } = part.getBoundingClientRect();
    if (isDrawn(part) && right > width + ROUNDING && left >= -ROUNDING && !isHeld(part)) {
      report(
        "outside",
        part,
        `Runs from ${Math.round(left)} to ${Math.round(right)} on a screen of ${width}`
      );
    }
  }
  for (const { box, part } of lines) {
    if (box.right <= width + ROUNDING && box.left >= -ROUNDING) {
      continue;
    }
    if (!isHeld(part)) {
      report(
        "outside",
        part,
        `Runs from ${Math.round(box.left)} to ${Math.round(box.right)} on a screen of ${width}`
      );
    }
  }

  // Cut off: words that go on past the box that clips them.
  for (const { box, part } of lines) {
    if (part.closest("[aria-hidden=true], [inert]")) {
      continue;
    }
    for (const holder of [part, ...parentsOf(part)]) {
      const style = styleOf(holder);
      if (scrolls(style.overflowX) || scrolls(style.overflowY)) {
        break;
      }
      const frame = holder.getBoundingClientRect();
      const isShortened = style.textOverflow === "ellipsis" || style.webkitLineClamp !== "none";
      const whole = part.closest(READ_WHOLE);
      // Some browsers measure only the words before the ellipsis, so the box itself has to say it.
      if (
        whole &&
        style.textOverflow === "ellipsis" &&
        holder.scrollWidth > holder.clientWidth + 2
      ) {
        report("cut off", whole, "The end of the words is behind an ellipsis");
        break;
      }
      if (
        clips(style.overflowX) &&
        box.right > frame.right + ROUNDING &&
        box.left < frame.right &&
        (whole || !isShortened)
      ) {
        report(
          "cut off",
          whole ?? part,
          `${Math.round(box.right - frame.right)} pixels of the words are cut off at the right${isShortened ? ", behind an ellipsis" : ""}`
        );
        break;
      }
      // Wholly past the edge of a box that nobody can scroll: no person ever sees them.
      if (clips(style.overflowX) && (box.left >= frame.right || box.right <= frame.left)) {
        report("unseen", part, "Outside the box that cuts them off, and nobody can scroll it");
        break;
      }
      const hidden = box.bottom - frame.bottom;
      if (clips(style.overflowY) && !isShortened && hidden > 3 && hidden < box.height - 3) {
        report(
          "cut off",
          whole ?? part,
          `${Math.round(hidden)} of ${Math.round(box.height)} pixels of a line are cut off at the foot`
        );
        break;
      }
    }
    // Words that run out of their own button.
    const button = part.closest("button, a[href], [role=tab], [role=button]");
    if (button && styleOf(button).display !== "inline") {
      const frame = button.getBoundingClientRect();
      const past = Math.max(box.right - frame.right, frame.left - box.left);
      if (
        past > 2 &&
        ![part, ...parentsOf(part)].some(
          (each) => button.contains(each) && clips(styleOf(each).overflowX)
        )
      ) {
        report("cut off", button, `The words run ${Math.round(past)} pixels out of the button`);
      }
    }
  }

  const shown = (selector: string) => [...document.querySelectorAll(selector)].filter(isDrawn);
  const menus = shown("[role=menu], [role=listbox]");
  const windows = menus.length > 0 ? menus : shown("[role=dialog], [role=alertdialog]").slice(-1);
  const isInFront = (part: Element) =>
    windows.length === 0 || windows.some((each) => each.contains(part));

  // Words on words, and words behind a block. A layer that lets presses through still hides.
  /** A sheet that lets less than a tenth through hides what is behind it, and so does a blurred one. */
  const isSeeThrough = ({ backdropFilter, backgroundColor }: CSSStyleDeclaration) =>
    backgroundColor === "transparent" ||
    (/[,/]\s*0(?:\.[0-8]\d*)?\)$/.test(backgroundColor) && !/blur\(\d{2}/.test(backdropFilter));
  const seeAll = document.head.appendChild(document.createElement("style"));
  seeAll.textContent = "*, ::before, ::after { pointer-events: auto !important }";
  /** The part that hides this spot of a line, `null` for none, or `undefined` if the line is not there. */
  const hiddenBy = (part: Element, x: number, y: number) => {
    let above: Element | null = null;
    for (const each of document.elementsFromPoint(x, y)) {
      const style = styleOf(each);
      const { backgroundImage, opacity, position } = style;
      // A block inside the part that is laid over its words hides them as well as any other.
      const isLaidOver = each !== part && ["absolute", "fixed"].includes(position);
      if (part.contains(each) && !isLaidOver) {
        return above;
      }
      if (each.closest(placedLive) !== part.closest(placedLive)) {
        continue;
      }
      const isSolid =
        !isSeeThrough(style) || backgroundImage !== "none" || each.matches("img, video, canvas");
      if (isSolid && Number(opacity) > 0.9 && !(each.contains(part) || isClippedAway(each))) {
        above ??= each;
      }
    }
  };
  const byPlace = [...lines].sort((one, other) => one.box.top - other.box.top);
  for (const [index, one] of byPlace.entries()) {
    for (const other of byPlace.slice(index + 1)) {
      if (other.box.top >= one.box.bottom) {
        break;
      }
      if (
        one.part === other.part ||
        one.part.contains(other.part) ||
        other.part.contains(one.part) ||
        one.part.closest(placedLive) !== other.part.closest(placedLive)
      ) {
        continue;
      }
      // The names of the columns that stay in view lie on the first ones until the page scrolls.
      const isItsCopy =
        wordsOf(one.part) === wordsOf(other.part) &&
        (["left", "right", "top", "bottom"] as const).every(
          (side) => Math.abs(one.box[side] - other.box[side]) < ROUNDING
        );
      if (isItsCopy) {
        continue;
      }
      const low = Math.min(one.box.height, other.box.height);
      const common = (first: DOMRect, second: DOMRect) => ({
        bottom: Math.min(first.bottom, second.bottom),
        left: Math.max(first.left, second.left),
        right: Math.min(first.right, second.right),
        top: Math.max(first.top, second.top),
      });
      const isOver = ({ bottom, left, right, top }: ReturnType<typeof common>) =>
        right - left >= 4 && bottom - top >= low * 0.35;
      if (!isOver(common(one.box, other.box))) {
        continue;
      }
      const isOnScreen = one.box.top >= 0 && one.box.bottom <= height;
      if (!isOnScreen) {
        scrollTo(one.part, "center");
      }
      const spot = common(one.placeNow(), other.placeNow());
      const [x, y] = [(spot.left + spot.right) / 2, (spot.top + spot.bottom) / 2];
      const isPainted = [one, other].every(({ part }) => hiddenBy(part, x, y) === null);
      if (isOver(spot) && isPainted) {
        report(
          "overlap",
          one.part,
          `Lies ${Math.round(spot.right - spot.left)} by ${Math.round(spot.bottom - spot.top)} pixels over "${wordsOf(other.part)}"`
        );
      }
      if (!isOnScreen) {
        window.scrollTo({ behavior: "instant", left: start.x, top: start.y });
      }
    }
  }

  // Words that nobody can see: in no colour, in the colour behind them, or under a block.
  const paper = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const colours = new Map<string, readonly number[]>();
  /** Red, green, blue and how solid, whatever way the colour is written. */
  const colourOf = (written: string) => {
    const known = colours.get(written);
    if (known || !paper) {
      return known ?? [0, 0, 0, 0];
    }
    paper.clearRect(0, 0, 1, 1);
    paper.fillStyle = written;
    paper.fillRect(0, 0, 1, 1);
    const found = [...paper.getImageData(0, 0, 1, 1).data];
    colours.set(written, found);
    return found;
  };
  /** The one plain colour behind a part. Nothing when a picture or a layer may lie between. */
  const groundOf = (part: Element) => {
    for (const each of [part, ...parentsOf(part), document.body, root]) {
      const { backdropFilter, backgroundColor, backgroundImage, position } = styleOf(each);
      const [red, green, blue, solid] = colourOf(backgroundColor);
      if (backgroundImage !== "none" || backdropFilter !== "none") {
        return null;
      }
      if (solid === 255) {
        return { colour: [red, green, blue], holder: each };
      }
      if (solid > 0 || position === "absolute" || position === "fixed") {
        return null;
      }
    }
    return { colour: [255, 255, 255], holder: root };
  };
  /** A sheet of paper that is no parent of the words can still be what they are written on. */
  const isPaintedBetween = ({ part, placeNow }: Line, holder: Element) => {
    scrollTo(part, "center");
    const { height: h, left, top, width: w } = placeNow();
    const stack = document.elementsFromPoint(left + w / 2, top + h / 2);
    const between = stack.slice(stack.indexOf(part), stack.indexOf(holder));
    return between.some(
      (each) =>
        !each.contains(part) ||
        ["::before", "::after"].some(
          (extra) => !["none", "normal"].includes(getComputedStyle(each, extra).content)
        )
    );
  };
  const looked = new Set<Element>();
  for (const line of byPlace) {
    const { part } = line;
    if (part.closest("[aria-hidden=true], [inert]") || !isInFront(part) || looked.has(part)) {
      continue;
    }
    looked.add(part);
    const style = styleOf(part);
    const ink = colourOf(style.webkitTextFillColor || style.color);
    const isCutFromPicture = [part, ...parentsOf(part)].some(
      (each) => styleOf(each).backgroundClip === "text"
    );
    if (ink[3] < 13 && !isCutFromPicture) {
      report("unseen", part, "The words have no colour");
      continue;
    }
    const ground = ink[3] > 250 && !isCutFromPicture ? groundOf(part) : null;
    const isAlike = ground?.colour.every((shade, index) => Math.abs(shade - ink[index]) < 8);
    if (ground && isAlike && !isPaintedBetween(line, ground.holder)) {
      report("unseen", part, "The words have the colour of what is behind them");
      continue;
    }
    const hiding = () => {
      const { height: h, left, top, width: w } = line.placeNow();
      return [0.1, 0.5, 0.9].map((share) => hiddenBy(part, left + w * share, top + h / 2));
    };
    // It may be further down, or only for the moment under a bar that floats: look again elsewhere.
    if (!hiding().includes(null)) {
      const places = (["center", "end", "start"] as const).flatMap((block) => {
        scrollTo(part, block);
        return hiding();
      });
      const above = places.find(Boolean);
      if (above && places.every(Boolean)) {
        report("unseen", part, `Behind ${above.tagName.toLowerCase()} "${wordsOf(above)}"`);
      }
    }
  }
  seeAll.remove();
  window.scrollTo({ behavior: "instant", left: start.x, top: start.y });

  // Under something, or too small.
  const targets: { box: DOMRect; floats: boolean; part: HTMLElement }[] = [];
  for (const part of document.querySelectorAll<HTMLElement>(PRESSABLE)) {
    const size = part.getBoundingClientRect();
    if (
      !isDrawn(part) ||
      part.closest(OUT_OF_REACH) ||
      isForReaders(part) ||
      size.width < 2 ||
      size.height < 2 ||
      styleOf(part).pointerEvents === "none" ||
      !isInFront(part)
    ) {
      continue;
    }
    // Shown only while it has the focus of a keyboard.
    if (part.matches('a[href^="#"]') && (size.bottom <= 0 || size.right <= 0)) {
      continue;
    }
    const isInText =
      styleOf(part).display === "inline" &&
      (part.parentElement?.textContent ?? "").trim().length >
        (part.textContent ?? "").trim().length;
    const label =
      part.closest("label") ??
      (part.id ? document.querySelector(`label[for="${CSS.escape(part.id)}"]`) : null);
    const target =
      part.matches(
        "input[type=checkbox], input[type=radio], [role=checkbox], [role=radio], [role=switch]"
      ) && label
        ? label.getBoundingClientRect()
        : size;
    const after = styleOf(part).position === "static" ? null : getComputedStyle(part, "::after");
    const reach =
      after && after.content !== "none" && after.position === "absolute"
        ? {
            height: Number.parseFloat(after.height) || 0,
            width: Number.parseFloat(after.width) || 0,
          }
        : { height: 0, width: 0 };
    const [h, w] = [Math.max(target.height, reach.height), Math.max(target.width, reach.width)];
    if (isPhone && !isInText) {
      const middle = { x: target.left + target.width / 2, y: target.top + target.height / 2 };
      targets.push({
        box: new DOMRect(middle.x - w / 2, middle.y - h / 2 + window.scrollY, w, h),
        floats: floatsAbove(part),
        part,
      });
    }
    if (isSecondLook) {
      continue;
    }
    // A row or a card opens as a whole, whatever of it is pressed.
    const row = part.matches("[data-record-opener]")
      ? (part.closest("tr, li, article, [role=row]") ?? part.offsetParent)
      : null;
    const isPart = (hit: Element) =>
      [part, label, row].some((each) => each?.contains(hit)) ||
      (hit.closest("label")?.contains(part) ?? false);
    // As a person would: where it is, and otherwise after scrolling it to another place.
    const found = (["nearest", "center", "end", "start"] as const).map((block) => {
      scrollTo(part, block);
      const [box] = part.getClientRects();
      return box
        ? document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
        : null;
    });
    if (!found.some((each) => each && isPart(each))) {
      const above = found.find(Boolean);
      report(
        "covered",
        part,
        above
          ? `Under ${above.tagName.toLowerCase()} "${wordsOf(above)}"`
          : "Outside the screen, and it cannot be scrolled to"
      );
    }
  }
  // A small one is still easy to hit when nothing else to press is near (WCAG 2.5.8).
  for (const { box, floats, part } of targets) {
    if (Math.min(box.width, box.height) >= smallestTarget - ROUNDING) {
      continue;
    }
    const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
    const half = smallestTarget / 2;
    const near = targets.find((other) => {
      if (
        other.floats !== floats ||
        other.part === part ||
        other.part.contains(part) ||
        part.contains(other.part)
      ) {
        return false;
      }
      const dx = Math.max(other.box.left - x, 0, x - other.box.right);
      const dy = Math.max(other.box.top - y, 0, y - other.box.bottom);
      return Math.hypot(dx, dy) < half - 0.5;
    });
    if (near) {
      report(
        "small target",
        part,
        `${Math.round(box.width)} by ${Math.round(box.height)} pixels, beside "${wordsOf(near.part)}"`
      );
    }
  }
  window.scrollTo({ behavior: "instant", left: start.x, top: start.y });
  // What lies over a button hides its words too, which is one fault and not two.
  return [...faults.values()].filter(
    ({ part, rule }) => !(rule === "unseen" && faults.has(`covered ${part}`))
  );
}
