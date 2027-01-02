/** Where a form goes that was sent without its scripts. The address reads nothing and leads back. */
export const EARLY_FORM_PATH = "/api/early-form";

/**
 * Every `<form>` carries this. A form without it is a GET form until its scripts have started: sent then,
 * it puts all its fields in the address, a password too, and with it in the browser's history and the
 * server's request log. A password manager can send a form without asking the page at all.
 */
export const PRIVATE_FORM = { action: EARLY_FORM_PATH, method: "post" } as const;

/**
 * Runs in the page before any form can be sent. Our forms are answered by their scripts, which stop the
 * browser's own sending. A form that nobody answered is not ready: it stays as it is, with its words, and
 * the line of `EarlyPress` under its button says so. Nothing is sent later by itself. Another button that
 * is pressed too early shows the line right after it, or else the one of its form. Once the page is ready
 * that line is no longer there to be shown.
 */
export const HOLD_UNANSWERED_FORMS = `(()=>{
const line="[data-early-press]",show=(e)=>{e&&(e.hidden=false)};
addEventListener("submit",(e)=>{e.defaultPrevented||(e.preventDefault(),show(e.target.querySelector("[type=submit]~* "+line)))});
addEventListener("click",(e)=>{const b=e.target.closest?.("button[type=button]");b&&show(b.parentElement?.querySelector(":scope>[role=status]>"+line)||b.closest("form,search")?.querySelector(line))});
})()`;
