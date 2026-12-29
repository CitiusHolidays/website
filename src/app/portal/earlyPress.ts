/** A press on a button that React had not answered. */
export interface HeldPress {
  at: number;
  button: HTMLElement;
  /** When the button was first found gone. */
  goneAt?: number;
  href: string;
  label: string;
  /** When the finger was lifted off a link that had gone. */
  liftedAt?: number;
  /** The text of the table row or list item it stands in: the record it acts on. */
  row: string | null;
}

interface EarlyPress {
  /** The mouse or finger went down and React did not answer, so the click after it is half a press. */
  down: boolean;
  held: HeldPress | null;
  /** The pressed button went away before the click, which now lands on whatever is there instead. */
  kept: boolean;
  /** The press is being given again, so the script does not hold it as a new one. */
  replaying: boolean;
  /** Where a press began that React did not answer. */
  start: { held: HeldPress; x: number; y: number } | null;
}

declare global {
  interface Window {
    citiusEarlyPress?: EarlyPress;
  }
}

/** Kept in step with the wrapper in `PortalEntry`: what opens outside it was never sent by the server. */
const BUTTONS = '[data-portal-entry] button[type="button"]';

/**
 * Links work without React. One that is drawn again under the finger gets no click, and is followed for
 * the person. What a browser does with another window, a download or a mail address stays with the
 * browser, and so does a press after which the person did anything else.
 */
const LINKS = "[data-portal-entry] a[href]:not([target],[download])";

/** What a person can have opened after the press. Following a link would close it. */
const OPENED = "[role=dialog],[role=alertdialog],[role=menu],[role=listbox],dialog[open]";

const ROWS = "tr,li,[role=row],[role=listitem]";

/** A finger that moved further than this did not press. */
const SAME_PLACE_PX = 10;

/**
 * Runs in the page before anything can be pressed. It holds the last press on a button until React
 * answers it. Links and form fields work without React and are left to the browser, and pressing
 * anything else, typing, or Escape, forgets the held press. The first touch can make React draw the page again
 * while its code is on the way: the button is gone when the finger lifts, and no click reaches it.
 * Another button that took its place by then gets nothing.
 */
export const HOLD_EARLY_PRESSES = `(()=>{
const p=window.citiusEarlyPress={down:false,held:null,kept:false,replaying:false,start:null};
const on=(type,run)=>addEventListener(type,run,true);
const buttonAt=(e)=>e.target.closest?.('${BUTTONS}');
const linkAt=(e)=>{
const link=e.ctrlKey||e.metaKey||e.shiftKey||e.altKey?null:e.target.closest?.('${LINKS}');
return link&&/^https?:$/.test(link.protocol)?link:null
};
const dropLink=()=>{if(p.held?.button.matches("a"))p.held=null};
const hold=(button)=>({at:Date.now(),button,href:location.href,label:button.textContent+"|"+button.getAttribute("aria-label"),row:button.closest("${ROWS}")?.textContent??null});
on("pointerdown",(e)=>{const button=e.button?null:buttonAt(e)??linkAt(e);dropLink();p.kept=false;p.start=button?{held:hold(button),x:e.clientX,y:e.clientY}:null});
on("pointercancel",()=>{p.start=null});
on("contextmenu",()=>{p.start=null;dropLink()});
on("wheel",dropLink);
on("pointerup",(e)=>{
const s=p.start;p.start=null;
if(s&&!s.held.button.getClientRects().length&&Math.hypot(e.clientX-s.x,e.clientY-s.y)<${SAME_PLACE_PX}){p.held=s.held;p.held.liftedAt=Date.now();p.kept=true}
});
on("mousedown",()=>{p.down=true});
on("keydown",(e)=>{p.down=false;p.kept=false;dropLink();if(e.key==="Escape")p.held=null});
on("input",()=>{p.held=null});
on("click",(e)=>{
if(p.replaying)return;
const button=buttonAt(e);
const kept=p.kept&&e.detail>0;p.kept=false;
if(kept&&!e.target.closest?.("button,a,input,select,textarea,label")){e.stopImmediatePropagation();return}
const next=button?hold(button):null;
const link=kept&&!button&&e.target.closest?.("a[href]");
if(link){
if(link.href!==p.held?.button.href){e.stopImmediatePropagation();e.preventDefault()}
p.held=null;return
}
if(kept&&next&&(next.label!==p.held?.label||next.row!==p.held.row)){p.held=null;e.stopImmediatePropagation();return}
p.held=next;
if(button&&p.down&&e.detail)e.stopImmediatePropagation();
p.down=false;
})})()`;

const REPLAY_EVERY_MS = 50;
/** After this long the person has moved on. */
const HOLD_MS = 30_000;
/** The browser's own click comes well before this, when the finger is lifted over the link itself. */
const CLICK_MS = 100;
/** A page that is drawn again has its buttons back well before this. */
const GONE_MS = 5000;

const isShown = (element: Element) => element.getClientRects().length > 0;

const labelOf = (button: Element) => `${button.textContent}|${button.getAttribute("aria-label")}`;

const rowOf = (button: Element) => button.closest(ROWS)?.textContent ?? null;

/**
 * The pressed button, or the one that took its place when React drew the page again. Buttons of one
 * name in different rows act on different records, so a row's button is never looked for by name.
 */
function currentButton({ button, label, row }: HeldPress) {
  if (button.matches("a")) {
    const same = [...document.querySelectorAll<HTMLElement>(LINKS)].filter(
      (link) =>
        link.getAttribute("href") === button.getAttribute("href") &&
        labelOf(link) === label &&
        isShown(link)
    );
    // A row's words change when its figures arrive. Then only a link that has no double is followed.
    return same.find((link) => rowOf(link) === row) ?? (same.length === 1 ? same[0] : null) ?? null;
  }
  if (button.isConnected) {
    return labelOf(button) === label && rowOf(button) === row ? button : null;
  }
  if (row !== null) {
    return null;
  }
  const same = [...document.querySelectorAll<HTMLElement>(BUTTONS)].filter(
    (candidate) => labelOf(candidate) === label && rowOf(candidate) === null
  );
  return same.length === 1 ? (same[0] ?? null) : null;
}

/** React has the event, so nothing is held any more. */
export function answerPress() {
  const early = window.citiusEarlyPress;
  if (early) {
    early.held = null;
  }
}

export function answerPointerDown() {
  const early = window.citiusEarlyPress;
  // The menu hears a press on a page that has not started. A link that stays needs no help either way.
  if (early && !early.start?.held.button.matches("a")) {
    early.start = null;
  }
}

export function answerMouseDown() {
  const early = window.citiusEarlyPress;
  if (early) {
    early.down = false;
  }
}

function pressAgain(early: EarlyPress, { liftedAt = 0 }: HeldPress, button: HTMLElement) {
  if (button.matches("a")) {
    if (Date.now() - liftedAt < CLICK_MS) {
      return;
    }
    // It leaves the page by itself, and only once.
    early.held = null;
  }
  early.replaying = true;
  button.click();
  early.replaying = false;
}

/** The person has moved on, or did something else after they pressed a link. */
function isOver(held: HeldPress) {
  const now = Date.now();
  const isLink = held.button.matches("a");
  // React can hide a link before it takes it away.
  if (!held.button.isConnected || (isLink && !isShown(held.button))) {
    held.goneAt ??= now;
  }
  return (
    now - held.at > HOLD_MS ||
    now - (held.goneAt ?? now) > GONE_MS ||
    held.href !== window.location.href ||
    (isLink && [...document.querySelectorAll(OPENED)].some(isShown))
  );
}

/** Gives a held press again until React answers it, or drops it when it no longer fits the page. */
export function replayEarlyPresses() {
  const replay = () => {
    const early = window.citiusEarlyPress;
    const held = early?.held;
    if (!(early && held)) {
      return;
    }
    const expired = isOver(held);
    const button = expired ? null : currentButton(held);
    if (!button) {
      // A page that is being drawn again has no such button for a moment.
      if (expired || (held.button.isConnected && !held.button.matches("a"))) {
        early.held = null;
      }
      return;
    }
    if (button.matches(":disabled, [aria-disabled='true']")) {
      early.held = null;
      return;
    }
    if (isShown(button)) {
      pressAgain(early, held, button);
    }
  };
  replay();
  const timer = setInterval(replay, REPLAY_EVERY_MS);
  return () => clearInterval(timer);
}
