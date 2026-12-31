"use client";

import { useEffect, useRef, useState } from "react";
import { createClientAiMessage } from "@/lib/ai/uiMessageStream";
import { isRuntimeObject, isRuntimeString } from "../../lib/runtimeValues";
import { streamChatResponse } from "./chatbotStream";

const CONCIERGE_SECURITY_PENDING = "Complete the security check before asking Citius Concierge.";

/** The parts worth keeping. Older saved chats also hold tool and progress parts nothing draws now. */
const KEPT_PART_TYPES = new Set(["error", "text"]);
const CHAT_HISTORY_KEY = "citius-chat-history:v5";
const MAX_STORED_MESSAGES = 20;
const MAX_STORED_PART_CHARS = 8000;
const MAX_STORED_HISTORY_CHARS = 96_000;
/** What /api/chat takes: 20 messages of 4,000 characters, in 64 KB with room for the other fields. */
const MAX_SENT_MESSAGES = 20;
const MAX_SENT_PART_CHARS = 4000;
const MAX_SENT_BYTES = 56 * 1024;

function restoredAssistantTerminalState(message) {
  if (message.role !== "assistant") {
    return;
  }
  if (message.terminalState === "generating") {
    return "interrupted";
  }
  return message.terminalState || "complete";
}

/**
 * The latest part of the conversation, cut to what the server takes. It opens with a question, and
 * the newest question always goes.
 */
export function messagesToSend(messages) {
  const sent = messages.slice(-MAX_SENT_MESSAGES).map(({ id, parts, role }) => ({
    id,
    parts: (parts ?? []).flatMap((part) =>
      part?.type === "text" && isRuntimeString(part.text)
        ? [{ text: part.text.slice(0, MAX_SENT_PART_CHARS), type: "text" }]
        : []
    ),
    role,
  }));
  const size = () => new TextEncoder().encode(JSON.stringify(sent)).length;
  while (sent.length > 1 && (sent[0].role !== "user" || size() > MAX_SENT_BYTES)) {
    sent.shift();
  }
  return sent;
}

export function boundStoredMessages(messages) {
  const bounded = messages.slice(-MAX_STORED_MESSAGES).map((message) => ({
    ...message,
    parts: Array.isArray(message.parts)
      ? message.parts.flatMap((part) => {
          if (
            !(
              part &&
              isRuntimeObject(part) &&
              KEPT_PART_TYPES.has(part.type) &&
              isRuntimeString(part.text)
            )
          ) {
            return [];
          }
          return [{ ...part, text: part.text.slice(0, MAX_STORED_PART_CHARS) }];
        })
      : [],
  }));

  while (bounded.length > 1 && JSON.stringify(bounded).length > MAX_STORED_HISTORY_CHARS) {
    bounded.shift();
  }
  return bounded;
}

function loadStoredMessages() {
  if (!("window" in globalThis)) {
    return [];
  }
  const savedMessages = window.sessionStorage.getItem(CHAT_HISTORY_KEY);
  if (!savedMessages) {
    return [];
  }

  try {
    const parsedMessages = JSON.parse(savedMessages);
    return Array.isArray(parsedMessages)
      ? boundStoredMessages(
          parsedMessages.flatMap((message, messageIndex) => {
            if (!(message && (message.role === "assistant" || message.role === "user"))) {
              return [];
            }
            const parts = Array.isArray(message.parts)
              ? message.parts.map((part, partIndex) => ({
                  ...part,
                  id: part?.id || `${message.role}-${messageIndex}-part-${partIndex}`,
                }))
              : [];
            return [
              {
                ...message,
                parts,
                terminalState: restoredAssistantTerminalState(message),
              },
            ];
          })
        )
      : [];
  } catch (error) {
    console.error("Error loading chat history:", error);
    window.sessionStorage.removeItem(CHAT_HISTORY_KEY);
    return [];
  }
}

function persistMessages(messages) {
  if (!("window" in globalThis)) {
    return;
  }
  const bounded = boundStoredMessages(messages);
  if (bounded.length > 0) {
    window.sessionStorage.setItem(CHAT_HISTORY_KEY, JSON.stringify(bounded));
  } else {
    window.sessionStorage.removeItem(CHAT_HISTORY_KEY);
  }
}

function createUserMessage(text) {
  const id = `user-${crypto.randomUUID()}`;
  return {
    id,
    parts: [{ id: `${id}-text`, text, type: "text" }],
    role: "user",
  };
}

/**
 * The conversation: what was asked, the answer as it is drawn, and what the visitor can do about it.
 *
 * @param {{ takeSecurityToken?: (signal: AbortSignal) => Promise<string>, turnstileRequired?: boolean }} options
 */
export function useChatbotConversation({ takeSecurityToken, turnstileRequired = false } = {}) {
  const activeRequest = useRef(null);
  const latestMessages = useRef(null);
  const [messages, setMessages] = useState(loadStoredMessages);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const inputRows = Math.min(Math.max(1, input.split("\n").length), 3);

  const handleInputChange = (event) => setInput(event.target.value);

  const ask = async (question) => {
    if (activeRequest.current) {
      return;
    }
    const controller = new AbortController();
    const id = `assistant-${crypto.randomUUID()}`;
    activeRequest.current = controller;
    setMessages([...question, createClientAiMessage(id)]);
    setErrorMessage("");
    setIsLoading(true);

    let missedSecurityCheck = false;
    await streamChatResponse({
      id,
      messages: messagesToSend(question),
      onMessage: (message) => {
        // After Stop the last change still arrives here, with the words that were on screen.
        setMessages((current) => current.map((entry) => (entry.id === id ? message : entry)));
      },
      signal: controller.signal,
      takeSecurityToken: async () => {
        const token = (await takeSecurityToken?.(controller.signal)) || "";
        if (turnstileRequired && !token && !controller.signal.aborted) {
          missedSecurityCheck = true;
          controller.abort("security-check-missing");
        }
        return token;
      },
    });

    if (missedSecurityCheck) {
      setMessages(question);
      setErrorMessage(CONCIERGE_SECURITY_PENDING);
    }
    if (activeRequest.current === controller) {
      activeRequest.current = null;
      setIsLoading(false);
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    const text = input.trim();
    if (!text || isLoading) {
      return;
    }
    setInput("");
    // On a phone the keyboard would cover the answer. Elsewhere the next question can be typed.
    if (window.matchMedia?.("(pointer: coarse)").matches) {
      document.activeElement?.blur();
    }
    await ask([...messages, createUserMessage(text)]);
  };

  const cancelActiveRequest = () => {
    const controller = activeRequest.current;
    activeRequest.current = null;
    controller?.abort("user-cancelled");
    setIsLoading(false);
  };

  const clearConversation = () => {
    cancelActiveRequest();
    setMessages([]);
    setErrorMessage("");
  };

  /** Asks the last question again, in place of its answer. */
  const answerAgain = async () => {
    const lastQuestion = messages.findLastIndex(({ role }) => role === "user");
    if (lastQuestion >= 0 && !isLoading) {
      await ask(messages.slice(0, lastQuestion + 1));
    }
  };

  // Written when an answer is done and when the page is left, never while words are appearing.
  useEffect(() => {
    latestMessages.current = messages;
    if (!isLoading) {
      persistMessages(messages);
    }
  }, [isLoading, messages]);

  useEffect(() => {
    const keep = () => persistMessages(latestMessages.current ?? []);
    window.addEventListener("pagehide", keep);
    return () => {
      window.removeEventListener("pagehide", keep);
      activeRequest.current?.abort("component-unmounted");
      activeRequest.current = null;
    };
  }, []);

  return {
    answerAgain,
    cancelActiveRequest,
    clearConversation,
    errorMessage,
    handleInputChange,
    handleSubmit,
    input,
    inputRows,
    isLoading,
    messages,
    setInput,
  };
}
