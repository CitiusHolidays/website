/** Marks the list of travellers, which stays when the button that was pressed has gone. */
export const INVITE_LIST = "invite-list";

/** Keeps the person's place: with nothing focused, the keyboard would start at the top of the page. */
export function focusInviteList() {
  if (document.activeElement === document.body) {
    document.getElementById(INVITE_LIST)?.focus({ preventScroll: true });
  }
}
