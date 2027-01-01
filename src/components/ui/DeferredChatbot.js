"use client";

import { useEffect, useState } from "react";
import { useLatePart } from "@/lib/useLatePart";

const loadChatbot = () => import("./Chatbot").then((module) => module.default);

function LateChatbot() {
  const { part: Chatbot } = useLatePart("the Concierge button", loadChatbot);
  return Chatbot ? <Chatbot /> : null;
}

export default function DeferredChatbot() {
  const [isReady, setIsReady] = useState(false);

  useEffect(() => {
    if ("requestIdleCallback" in window) {
      const idleId = window.requestIdleCallback(
        () => {
          setIsReady(true);
        },
        { timeout: 4000 }
      );

      return () => window.cancelIdleCallback(idleId);
    }

    const timeoutId = window.setTimeout(() => {
      setIsReady(true);
    }, 2500);

    return () => window.clearTimeout(timeoutId);
  }, []);

  return isReady ? <LateChatbot /> : null;
}
