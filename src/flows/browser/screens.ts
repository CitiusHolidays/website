import { nameOf } from "./accessibility";
import type { FlowTab } from "./tab";
import { currentDevice, duringOneLook, isVisible } from "./visibility";

/** One screen a flow was on, for a real layout engine to draw. */
export interface KeptScreen {
  height: number;
  html: string;
  name: string;
  /** Its buttons, links and fields by name, each with the place it is in. */
  parts: string[];
  phone: boolean;
  /** The file name of the picture to save of it. */
  picture?: string | undefined;
  width: number;
}

const ID = /[A-Za-z0-9_]{32}/g;
const WINDOWS = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';
const PRESSABLE = "button, a[href], input, select, textarea, [role=menuitem], [role=option]";
/** Figures, codes and dates change, and the screen is still the same. */
const plain = (text: string) =>
  text
    .replace(ID, "…")
    .replace(/E2E (?:[A-Z]\w* ?)+/g, "someone")
    .replace(/\d+/g, "0");
const fileName = (text: string) => text.replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "");

function placeOf(tab: FlowTab) {
  const url = new URL(tab.url());
  const windows = [...document.querySelectorAll(WINDOWS)].filter(isVisible).map((part) => {
    const heading = part.querySelector("h1, h2, h3")?.textContent ?? "";
    return plain(`${part.getAttribute("role")} ${nameOf(part) || heading}`);
  });
  const tabs = [...document.querySelectorAll('[role="tab"][aria-selected="true"]')]
    .filter(isVisible)
    .map((part) => plain(nameOf(part)));
  return {
    isPage: tabs.length + windows.length === 0,
    place: [plain(url.pathname), ...tabs, ...windows].join(" · "),
  };
}

/** What has to be within reach here, by name: the open windows' own, or the whole page's. */
function partsOnScreen(place: string) {
  const windows = [...document.querySelectorAll(WINDOWS)].filter(isVisible);
  const roots = windows.length > 0 ? windows.slice(-1) : [document.body];
  const parts = roots.flatMap((root) =>
    [...root.querySelectorAll(PRESSABLE)]
      // One row stands for its list: another person's or client's name is no other screen.
      .filter((part) => !part.closest("tbody tr ~ tr, li ~ li, article ~ article"))
      .filter(isVisible)
      .map((part) => {
        const name = plain(part.getAttribute("aria-label") ?? part.textContent ?? "");
        // The menu around the pages is the same on each of them.
        return part.closest("aside, header, nav") ? `menu ${name}` : `${place} ${name}`;
      })
  );
  return [...new Set(parts)];
}

/**
 * Hands on each place a role was in, once. A spec's own pictures and the first look at each page are
 * saved as files too.
 */
export function keepScreens(send: (screen: KeptScreen) => void) {
  const kept = new Set<string>();
  const looked = new Set<string>();
  return (tab: FlowTab, asked?: string) => {
    // A page that still waits for its rows is not the screen a person works on.
    if (
      !document.querySelector("#portal-main") ||
      document.querySelector('#portal-main [aria-busy="true"]')
    ) {
      return;
    }
    const { height, phone, width } = currentDevice();
    const { isPage, place } = duringOneLook(() => placeOf(tab));
    // One role's same place is looked at once: naming every button at every step would cost more than
    // the steps themselves.
    const look = `${tab.context_.role} ${width} ${place} ${asked ?? ""}`;
    if (looked.has(look)) {
      return;
    }
    looked.add(look);
    const parts = duringOneLook(() => partsOnScreen(place)).map((part) => `${width} ${part}`);
    const size = width < 640 ? "phone" : "computer";
    const page = `${size} ${place}`;
    const isFirst = isPage && !kept.has(page);
    kept.add(page);
    const picture = asked || (isFirst ? fileName(`${place || "home"} ${size}`) : "");
    send({
      height,
      html: document.body.outerHTML,
      name: `${tab.context_.role} on a ${size}, ${place}`,
      parts,
      phone,
      picture: picture || undefined,
      width,
    });
  };
}
