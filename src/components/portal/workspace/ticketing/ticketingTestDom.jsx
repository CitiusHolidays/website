import { JSDOM } from "jsdom";
import { act } from "react";

// Read after the document exists: the menu and focus code looks for it as it loads.
let createRoot;
let PortalConfirmProvider;
let PortalFilterActionsProvider;
let PortalToastProvider;

/** A browser document for the mounted ticketing tests. */
export function createTicketingDom(path) {
  const dom = new JSDOM("<!doctype html><html><body></body></html>", {
    url: `https://citiusholidays.com${path}`,
  });
  let phone = false;
  return {
    close: () => dom.window.close(),
    install: async () => {
      Object.assign(globalThis, {
        cancelAnimationFrame: clearTimeout,
        getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
        IS_REACT_ACT_ENVIRONMENT: true,
        requestAnimationFrame: (callback) => setTimeout(callback, 0),
        window: dom.window,
      });
      for (const key of [
        "document",
        "Element",
        "Event",
        "HTMLElement",
        "KeyboardEvent",
        "MouseEvent",
        "MutationObserver",
        "Node",
      ]) {
        globalThis[key] = dom.window[key];
      }
      [
        { createRoot },
        { PortalConfirmProvider },
        { PortalFilterActionsProvider },
        { PortalToastProvider },
      ] = await Promise.all([
        import("react-dom/client"),
        import("@/components/portal/PortalConfirmDialog"),
        import("@/components/portal/PortalFilterActions"),
        import("@/components/portal/PortalToast"),
      ]);
      dom.window.matchMedia = () => ({
        addEventListener: () => undefined,
        matches: phone,
        removeEventListener: () => undefined,
      });
    },
    phone: () => {
      phone = true;
    },
    reset: () => {
      phone = false;
      document.body.replaceChildren();
      dom.window.localStorage.clear();
    },
  };
}

export async function mountTicketing(element, { moreToLoad = false } = {}) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const render = (next) =>
    act(async () =>
      root.render(
        <PortalFilterActionsProvider clearAllFilters={() => undefined} moreToLoad={moreToLoad}>
          <PortalToastProvider>
            <PortalConfirmProvider>{next}</PortalConfirmProvider>
          </PortalToastProvider>
        </PortalFilterActionsProvider>
      )
    );
  await render(element);
  const named = (name) =>
    [...document.querySelectorAll("button, a")].find(
      (item) => item.getAttribute("aria-label") === name || item.textContent.trim() === name
    );
  return {
    cards: () => container.querySelector(".portal-record-cards").textContent,
    click: (name) => act(async () => named(name).click()),
    container,
    headers: () => [...container.querySelectorAll("table thead th")].map((th) => th.textContent),
    named,
    openMenu: (name) =>
      act(async () => {
        const trigger = named(name);
        trigger.focus();
        trigger.dispatchEvent(
          new window.KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown" })
        );
        await new Promise((resolve) => setTimeout(resolve, 20));
      }),
    render,
    row: (index) => container.querySelectorAll("tbody tr")[index].textContent,
    unmount: () => act(async () => root.unmount()),
  };
}
