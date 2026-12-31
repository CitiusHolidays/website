"use client";

import { useEffect, useState } from "react";
import { SecurityTokens } from "@/lib/ai/securityTokens";

/**
 * The bot check of an AI feature. Give `checkKey` to the TurnstileWidget as its key and `checkProps`
 * as its props: drawing the widget again makes a new token, so a question never waits for the check.
 */
export function useSecurityTokens() {
  const [checkKey, setCheckKey] = useState(0);
  const [tokens] = useState(() => new SecurityTokens(() => setCheckKey((current) => current + 1)));

  useEffect(() => {
    const handleOnline = () => tokens.online();
    window.addEventListener("online", handleOnline);
    return () => {
      window.removeEventListener("online", handleOnline);
      tokens.clear();
    };
  }, [tokens]);

  return {
    checkKey,
    checkProps: {
      onError: () => tokens.failed(),
      onGone: () => tokens.failed(),
      onNeedsPerson: () => tokens.needsPerson(),
      onStart: () => tokens.started(),
      onTicked: () => tokens.ticked(),
      onVerify: (token) => tokens.put(token),
    },
    /** Without a box on the page, asking someone to complete the check would make no sense. */
    isBoxShown: () => tokens.isBoxShown,
    takeSecurityToken: (signal) => tokens.take(signal),
  };
}
