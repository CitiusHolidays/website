import { createContext } from "react";

/**
 * True for the fields of a form while it saves. A disabled `<fieldset>` stops the browser's own
 * controls; the tick boxes and choices that are no real inputs read this.
 */
export const SavingContext = createContext(false);
