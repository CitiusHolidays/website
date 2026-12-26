"use client";

import { createContext, use } from "react";

/** What each field of the surrounding form needs, by field id. */
export const FormChecksContext = createContext<Readonly<Record<string, string>>>({});

/** The line to show under a field: the caller's own, or else what the last save found. */
export function useFieldMessage(fieldId: string, own = "") {
  const messages = use(FormChecksContext);
  return own || messages[fieldId] || "";
}
