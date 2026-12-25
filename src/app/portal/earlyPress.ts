/** A press on a button that React had not answered. */
export interface HeldPress {
  at: number;
  button: HTMLElement;
  href: string;
  label: string;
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

/** A finger that moved further than this did not press. */
const SAME_PLACE_PX = 10;

/**
 * Runs in the page before anything can be pressed. It holds the last press on a button until React
 * answers it. Links and form fields work without React and are left to the browser, and pressing
 * anything else, or Escape, forgets the held press. The first touch can make React draw the page again
 * while its code is on the way: the button is gone when the finger lifts, and no click reaches it.
 */
export const HOLD_EARLY_PRESSES = `(()=>{
const p=window.citiusEarlyPress={down:false,held:null,kept:false,replaying:false,start:null};
const on=(type,run)=>addEventListener(type,run,true);
const buttonAt=(e)=>e.target.closest?.('${BUTTONS}');
const hold=(button)=>({at:performance.now(),button,href:location.href,label:button.textContent+"|"+button.getAttribute("aria-label")});
on("pointerdown",(e)=>{const button=e.button?null:buttonAt(e);p.kept=false;p.start=button?{held:hold(button),x:e.clientX,y:e.clientY}:null});
on("pointercancel",()=>{p.start=null});
on("pointerup",(e)=>{
const s=p.start;p.start=null;
if(s&&!s.held.button.getClientRects().length&&Math.hypot(e.clientX-s.x,e.clientY-s.y)<${SAME_PLACE_PX}){p.held=s.held;p.kept=true}
});
on("mousedown",()=>{p.down=true});
on("keydown",(e)=>{p.down=false;if(e.key==="Escape")p.held=null});
on("click",(e)=>{
if(p.replaying)return;
const button=buttonAt(e);
const kept=p.kept;p.kept=false;
if(kept&&!e.target.closest?.("button,a,input,select,textarea,label")){e.stopImmediatePropagation();return}
p.held=button?hold(button):null;
if(button&&p.down&&e.detail)e.stopImmediatePropagation();
p.down=false;
})})()`;

const REPLAY_EVERY_MS = 50;
/** After this long the person has moved on. */
const HOLD_MS = 30_000;

const labelOf = (button: Element) => `${button.textContent}|${button.getAttribute("aria-label")}`;

/** The pressed button, or the one that took its place when React drew the page again. */
function currentButton({ button, label }: HeldPress) {
  if (button.isConnected) {
    return labelOf(button) === label ? button : null;
  }
  const same = [...document.querySelectorAll<HTMLElement>(BUTTONS)].filter(
    (candidate) => labelOf(candidate) === label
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
  if (early) {
    early.start = null;
  }
}

export function answerMouseDown() {
  const early = window.citiusEarlyPress;
  if (early) {
    early.down = false;
  }
}

/** Gives a held press again until React answers it, or drops it when it no longer fits the page. */
export function replayEarlyPresses() {
  const replay = () => {
    const early = window.citiusEarlyPress;
    const held = early?.held;
    if (!(early && held)) {
      return;
    }
    const expired = performance.now() - held.at > HOLD_MS || held.href !== window.location.href;
    const button = expired ? null : currentButton(held);
    if (!button) {
      // A page that is being drawn again has no such button for a moment.
      if (expired || held.button.isConnected) {
        early.held = null;
      }
      return;
    }
    if (button.matches(":disabled, [aria-disabled='true']")) {
      early.held = null;
      return;
    }
    if (button.getClientRects().length === 0) {
      return;
    }
    early.replaying = true;
    button.click();
    early.replaying = false;
  };
  replay();
  const timer = setInterval(replay, REPLAY_EVERY_MS);
  return () => clearInterval(timer);
}
