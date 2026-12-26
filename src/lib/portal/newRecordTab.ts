/** Pages with several tabs, and the one that lists the records each dialog adds there. */
const LISTS_NEW = new Map([
  ["hotel", { pathname: "/portal/hotels", tab: "hotels" }],
  ["pnr", { pathname: "/portal/flights", tab: "pnrs" }],
]);

/** After a save, opens the tab that lists the record just added. An edit stays on its own tab. */
export function openNewRecordTab(modal: string | null, savedForm: { entityId?: string }) {
  const list = modal && !savedForm.entityId ? LISTS_NEW.get(modal) : undefined;
  if (list?.pathname !== window.location.pathname) {
    return;
  }
  const params = new URLSearchParams(window.location.search);
  params.set("tab", list.tab);
  window.history.replaceState(null, "", `${list.pathname}?${params}${window.location.hash}`);
}
