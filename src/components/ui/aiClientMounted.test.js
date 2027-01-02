import { afterAll, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import React, { act } from "react";
import { until } from "@/components/portal/portalTestWaits";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com",
});
const originalFetch = globalThis.fetch;
let ChatbotAnnouncement;
let ChatbotComposer;
let ChatbotMessageList;
let createRoot;
let JourneyPlanResponse;
let useChatbotConversation;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Node = dom.window.Node;
  globalThis.localStorage = dom.window.localStorage;
  globalThis.sessionStorage = dom.window.sessionStorage;
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: dom.window.navigator,
  });
  // React looks once, as it loads, whether there is a page to hear typing on.
  ({ createRoot } = await import("react-dom/client"));
  ({ JourneyPlanResponse } = await import("@/components/sacredBharat/JourneyPlannerPanel"));
  ({ ChatbotComposer } = await import("./ChatbotComposer"));
  ({ ChatbotAnnouncement, ChatbotMessageList } = await import("./ChatbotMessages"));
  ({ useChatbotConversation } = await import("./useChatbotConversation"));
});

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

afterAll(() => {
  globalThis.fetch = originalFetch;
  dom.window.close();
});

function assistantMessage(text, terminalState = "generating") {
  return {
    id: "assistant-1",
    parts: [{ id: "text-1", text, type: "text" }],
    role: "assistant",
    terminalState,
  };
}

function streamingFetchCapture() {
  let capturedSignal;
  const fetchImpl = (_url, options) => {
    capturedSignal = options.signal;
    const stream = new ReadableStream({
      start(controller) {
        const encoder = new TextEncoder();
        controller.enqueue(
          encoder.encode(
            'data: {"messageId":"server-1","type":"start"}\n\n' +
              'data: {"id":"text-1","type":"text-start"}\n\n' +
              'data: {"delta":"Partial answer","id":"text-1","type":"text-delta"}\n\n'
          )
        );
        options.signal.addEventListener(
          "abort",
          () => controller.error(new DOMException("aborted", "AbortError")),
          { once: true }
        );
      },
    });
    return Promise.resolve(
      new Response(stream, {
        headers: { "Content-Type": "text/event-stream" },
        status: 200,
      })
    );
  };
  return { fetchImpl, getSignal: () => capturedSignal };
}

function completedFetchCapture() {
  let requestCount = 0;
  return {
    fetchImpl() {
      requestCount += 1;
      const body = [
        { messageId: `server-${requestCount}`, type: "start" },
        { id: "text-1", type: "text-start" },
        { delta: `Answer ${requestCount}`, id: "text-1", type: "text-delta" },
        { finishReason: "stop", type: "finish" },
      ]
        .map((event) => `data: ${JSON.stringify(event)}\n\n`)
        .join("");
      return Promise.resolve(
        new Response(`${body}data: [DONE]\n\n`, {
          headers: { "Content-Type": "text/event-stream" },
          status: 200,
        })
      );
    },
    getRequestCount: () => requestCount,
  };
}

describe("Mounted AI clients", () => {
  test("Growing streamed text keeps the same mounted part node", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    await act(() => {
      root.render(
        React.createElement(ChatbotMessageList, {
          errorMessage: "",
          isLoading: true,
          messages: [assistantMessage("First")],
          onAnswerAgain: () => undefined,
        })
      );
    });
    const firstNode = container.querySelector(".chatbot-formatted");

    await act(() => {
      root.render(
        React.createElement(ChatbotMessageList, {
          errorMessage: "",
          isLoading: true,
          messages: [assistantMessage("First and second")],
          onAnswerAgain: () => undefined,
        })
      );
    });
    expect(container.querySelector(".chatbot-formatted")).toBe(firstNode);
    await act(async () => root.unmount());
  });

  test("Chat messages use one stable announcement owner without streaming token chatter", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    const announcedTerminalKeys = { current: new Set() };
    const renderChat = ({ errorMessage = "", isActive = true, isLoading, messages }) =>
      React.createElement(
        React.Fragment,
        null,
        React.createElement(ChatbotAnnouncement, {
          announcedTerminalKeys,
          errorMessage,
          isActive,
          isLoading,
          messages,
        }),
        React.createElement(ChatbotMessageList, {
          errorMessage,
          isLoading,
          messages,
          onAnswerAgain: () => undefined,
        })
      );
    await act(() => {
      root.render(
        renderChat({
          isLoading: true,
          messages: [
            {
              ...assistantMessage("First"),
              parts: [
                { id: "status", text: "Taking a little longer than usual", type: "status" },
                { id: "text-1", text: "First", type: "text" },
              ],
            },
          ],
        })
      );
    });

    const log = container.querySelector('[role="log"]');
    expect(log?.getAttribute("aria-live")).toBe("off");
    expect(log?.getAttribute("aria-label")).toBe("Citius Concierge conversation");
    expect(container.querySelectorAll('[role="status"]')).toHaveLength(1);
    expect(container.querySelector('[role="status"]')?.textContent).toBe(
      "Citius Concierge is preparing a response."
    );

    await act(() => {
      root.render(
        renderChat({
          isLoading: false,
          messages: [assistantMessage("First and second", "complete")],
        })
      );
    });
    expect(container.querySelectorAll('[role="status"]')).toHaveLength(1);
    expect(container.querySelector('[role="status"]')?.textContent).toBe(
      "Citius Concierge response 1: First and second"
    );
    expect(
      [...container.querySelectorAll("button")].some(
        (button) => button.getAttribute("aria-label") === "Regenerate response"
      )
    ).toBe(true);

    await act(() => {
      root.render(
        renderChat({
          isActive: false,
          isLoading: false,
          messages: [assistantMessage("First and second", "complete")],
        })
      );
    });
    expect(container.querySelector('[role="status"]')?.textContent).toBe("");
    await act(() => {
      root.render(
        renderChat({
          isLoading: false,
          messages: [assistantMessage("First and second", "complete")],
        })
      );
    });
    expect(container.querySelector('[role="status"]')?.textContent).toBe("");
    await act(async () => root.unmount());

    const reopenedRoot = createRoot(container);
    await act(() => {
      reopenedRoot.render(
        renderChat({
          isLoading: false,
          messages: [assistantMessage("First and second", "complete")],
        })
      );
    });
    expect(container.querySelector('[role="status"]')?.textContent).toBe("");
    await act(async () => reopenedRoot.unmount());

    const emptyCompletion = {
      ...assistantMessage("", "complete"),
      id: "assistant-empty",
      parts: [],
    };
    const failedRoot = createRoot(container);
    await act(() => {
      failedRoot.render(
        renderChat({
          errorMessage: "Citius Concierge could not complete that response. Please try again.",
          isLoading: false,
          messages: [emptyCompletion],
        })
      );
    });
    expect(container.querySelector('[role="status"]')?.textContent).toBe(
      "Citius Concierge could not complete that response. Please try again."
    );
    await act(() => {
      failedRoot.render(
        renderChat({
          errorMessage: "Citius Concierge could not complete that response. Please try again.",
          isActive: false,
          isLoading: false,
          messages: [emptyCompletion],
        })
      );
    });
    await act(() => {
      failedRoot.render(
        renderChat({
          errorMessage: "Citius Concierge could not complete that response. Please try again.",
          isLoading: false,
          messages: [emptyCompletion],
        })
      );
    });
    expect(container.querySelector('[role="status"]')?.textContent).toBe("");
    await act(async () => failedRoot.unmount());
  });

  test("A failure is announced with its reason, without the reference", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    const limited = {
      id: "assistant-limited",
      parts: [{ id: "error", text: "Please try again shortly. Reference: req_1", type: "error" }],
      role: "assistant",
      terminalState: "failed",
    };
    const announce = (message) =>
      act(() => {
        root.render(
          React.createElement(ChatbotAnnouncement, {
            announcedTerminalKeys: { current: new Set() },
            errorMessage: "",
            isActive: true,
            isLoading: false,
            messages: [message],
          })
        );
      });
    await announce(limited);
    expect(container.textContent).toBe("Please try again shortly.");
    await announce(assistantMessage("Half", "interrupted"));
    expect(container.textContent).toBe("Citius Concierge response could not be completed.");
    await act(async () => root.unmount());
  });

  test("Journey Planner formatted output does not mount unsafe HTML", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    const message = assistantMessage(
      "## Recommended journey\n<script>window.__unsafe = true</script>\nVisit Kashi.",
      "complete"
    );
    await act(() => {
      root.render(React.createElement(JourneyPlanResponse, { message }));
    });
    await until(() => container.textContent.includes("Recommended journey"));
    expect(container.querySelector("script")).toBeNull();
    expect(container.textContent).toContain("Recommended journey");
    await act(async () => root.unmount());
  });

  async function mountConversation(options) {
    const root = createRoot(document.createElement("div"));
    const mounted = { conversation: null, root };
    function Harness() {
      mounted.conversation = useChatbotConversation(options);
      return null;
    }
    await act(async () => root.render(React.createElement(Harness)));
    return mounted;
  }

  async function startQuestion(mounted, text) {
    await act(async () => mounted.conversation.setInput(text));
    let pending;
    await act(async () => {
      pending = mounted.conversation.handleSubmit({ preventDefault: () => undefined });
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    // Wrapped, because returning the promise itself would wait for the whole answer.
    return { pending };
  }

  const lastText = ({ conversation }) =>
    conversation.messages.at(-1).parts.find((part) => part.type === "text")?.text;

  test("Stop keeps the words on screen, stops the request, and frees the next question", async () => {
    const capture = streamingFetchCapture();
    globalThis.fetch = capture.fetchImpl;
    const mounted = await mountConversation();
    const { pending } = await startQuestion(mounted, "Plan a retreat");
    expect(capture.getSignal().aborted).toBe(false);
    const shown = lastText(mounted);
    expect("Partial answer").toStartWith(shown);
    await act(async () => mounted.conversation.cancelActiveRequest());
    expect(capture.getSignal().aborted).toBe(true);
    expect(mounted.conversation.isLoading).toBe(false);
    expect(mounted.conversation.messages.at(-1).terminalState).toBe("cancelled");
    expect(lastText(mounted)).toBe(shown);

    const next = completedFetchCapture();
    globalThis.fetch = next.fetchImpl;
    await startQuestion(mounted, "And Goa?");
    await until(() => !mounted.conversation.isLoading);
    expect(mounted.conversation.messages).toHaveLength(4);
    expect(lastText(mounted)).toBe("Answer 1");
    await act(async () => pending);
    expect(lastText(mounted)).toBe("Answer 1");
    await act(async () => mounted.root.unmount());
  });

  test("A box left unticked gives the question back, and a cut answer keeps its words", async () => {
    let requests = 0;
    let tokens = [];
    globalThis.fetch = (url) => {
      if (url !== "/api/chat") {
        return Promise.resolve(new Response(null));
      }
      requests += 1;
      const half = 'data: {"type":"text-delta","delta":"Half of an answer th"}\n\n';
      return Promise.resolve(new Response(half));
    };
    const options = {
      isBoxShown: () => true,
      takeSecurityToken: () => Promise.resolve(tokens.shift() ?? ""),
      turnstileRequired: true,
    };
    const mounted = await mountConversation(options);
    await startQuestion(mounted, "Kerala?");
    await until(() => !mounted.conversation.isLoading);
    expect(requests).toBe(0);
    expect(mounted.conversation.messages).toHaveLength(1);
    expect(mounted.conversation.errorMessage).toContain("security check");

    tokens = ["one"];
    await act(async () => mounted.conversation.answerAgain());
    await until(() => !mounted.conversation.isLoading);
    expect(requests).toBe(1);
    expect(lastText(mounted)).toBe("Half of an answer");
    expect(mounted.conversation.messages.at(-1).terminalState).toBe("interrupted");
    expect(mounted.conversation.errorMessage).toBe("");
    await act(async () => mounted.root.unmount());
  });

  test("A check that does not come, with no box to tick, is a failed answer like any other", async () => {
    globalThis.fetch = mock(() => Promise.resolve(new Response(null)));
    const mounted = await mountConversation({
      isBoxShown: () => false,
      takeSecurityToken: () => Promise.resolve(""),
      turnstileRequired: true,
    });
    await startQuestion(mounted, "Kerala?");
    await until(() => !mounted.conversation.isLoading);
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(mounted.conversation.errorMessage).toBe("");
    const answer = mounted.conversation.messages.at(-1);
    expect(answer.terminalState).toBe("failed");
    expect(answer.parts.map(({ text }) => text)).toEqual([
      "Citius Concierge could not complete that response. Please try again.",
    ]);
    await act(async () => mounted.root.unmount());
  });

  test("Component unmount aborts an active request", async () => {
    const capture = streamingFetchCapture();
    globalThis.fetch = capture.fetchImpl;
    const mounted = await mountConversation();
    const { pending } = await startQuestion(mounted, "Plan another retreat");
    await act(async () => mounted.root.unmount());
    expect(capture.getSignal().aborted).toBe(true);
    await pending;
  });

  test("The chat is saved when an answer is done, not while its words appear", async () => {
    const capture = streamingFetchCapture();
    globalThis.fetch = capture.fetchImpl;
    const mounted = await mountConversation();
    const { pending } = await startQuestion(mounted, "Plan a retreat");
    expect(sessionStorage.length).toBe(0);
    window.dispatchEvent(new window.Event("pagehide"));
    expect(sessionStorage.getItem("citius-chat-history:v5")).toContain("Plan a retreat");
    await act(async () => mounted.conversation.cancelActiveRequest());
    expect(sessionStorage.getItem("citius-chat-history:v5")).toContain("cancelled");
    await act(async () => pending);
    await act(async () => mounted.root.unmount());
  });

  test("A completed answer can be regenerated without duplicating the user turn", async () => {
    const capture = completedFetchCapture();
    globalThis.fetch = capture.fetchImpl;
    const mounted = await mountConversation();
    await startQuestion(mounted, "Plan a leadership retreat");
    await until(() => !mounted.conversation.isLoading);
    expect(capture.getRequestCount()).toBe(1);
    expect(mounted.conversation.messages).toHaveLength(2);

    await act(async () => mounted.conversation.answerAgain());

    expect(capture.getRequestCount()).toBe(2);
    expect(mounted.conversation.messages).toHaveLength(2);
    expect(lastText(mounted)).toBe("Answer 2");
    expect(sessionStorage.length).toBeGreaterThan(0);
    expect(localStorage.length).toBe(0);
    await act(async () => mounted.root.unmount());
  });

  /** The chat as a visitor has it: the conversation, and the box people type in. */
  async function openChat(options) {
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    function Chat() {
      const chat = useChatbotConversation(options);
      return React.createElement(
        React.Fragment,
        null,
        React.createElement(ChatbotMessageList, {
          errorMessage: chat.errorMessage,
          isLoading: chat.isLoading,
          messages: chat.messages,
          onAnswerAgain: chat.answerAgain,
        }),
        React.createElement(ChatbotComposer, {
          input: chat.input,
          inputRows: chat.inputRows,
          isLoading: chat.isLoading,
          onCancel: chat.cancelActiveRequest,
          onInputChange: chat.handleInputChange,
          onSubmit: chat.handleSubmit,
        })
      );
    }
    await act(async () => root.render(React.createElement(Chat)));
    const box = () => container.querySelector("textarea");
    const button = (words) =>
      [...container.querySelectorAll("button")].find((each) =>
        [each.getAttribute("aria-label"), each.textContent].includes(words)
      );
    const pressEnter = () =>
      box().dispatchEvent(
        new window.KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Enter" })
      );
    return {
      box,
      button,
      close: async () => {
        await act(async () => root.unmount());
        container.remove();
      },
      conversation: () => container.querySelector('[role="log"]').textContent,
      press: (words) => act(async () => button(words).click()),
      pressEnter: (times = 1) =>
        act(async () => {
          for (let press = 0; press < times; press += 1) {
            pressEnter();
          }
          await new Promise((resolve) => setTimeout(resolve, 20));
        }),
      type: (words) =>
        act(() => {
          const { set } = Object.getOwnPropertyDescriptor(
            window.HTMLTextAreaElement.prototype,
            "value"
          );
          set.call(box(), words);
          box().dispatchEvent(new window.Event("input", { bubbles: true }));
        }),
    };
  }
  const isFree = (chat) => () => chat.button("Send message") && !chat.button("Stop");

  test("While an answer comes, nothing is asked a second time and the next question stays in the box", async () => {
    const capture = streamingFetchCapture();
    let asked = 0;
    globalThis.fetch = (...given) => {
      asked += 1;
      return capture.fetchImpl(...given);
    };
    const chat = await openChat();
    await chat.type("Plan a retreat");
    // Two presses before the page is drawn again.
    await chat.pressEnter(2);
    expect(asked).toBe(1);
    expect(chat.conversation().split("Plan a retreat")).toHaveLength(2);
    expect(chat.button("Send message")).toBeUndefined();
    await chat.type("And Goa?");
    await chat.pressEnter();
    expect(asked).toBe(1);
    expect(chat.box().value).toBe("And Goa?");
    expect(chat.conversation()).not.toContain("And Goa?");
    await chat.press("Stop");
    expect(chat.button("Send message").disabled).toBe(false);
    await chat.pressEnter();
    expect(asked).toBe(2);
    expect(chat.conversation()).toContain("And Goa?");
    await chat.press("Stop");
    await chat.close();
  });

  test("A question the server refuses is said, and the box is free again", async () => {
    globalThis.fetch = () =>
      Promise.resolve(Response.json({ error: "Too many questions" }, { status: 429 }));
    const chat = await openChat();
    await chat.type("Plan a retreat");
    await chat.pressEnter();
    await until(isFree(chat));
    expect(chat.conversation()).toContain("Plan a retreat");
    expect(chat.conversation()).toContain("is handling many requests. Please try again shortly.");
    globalThis.fetch = completedFetchCapture().fetchImpl;
    await chat.type("And Goa?");
    expect(chat.button("Send message").disabled).toBe(false);
    await chat.pressEnter();
    await until(() => chat.conversation().includes("Answer 1"));
    expect(chat.conversation()).toContain("And Goa?");
    await chat.close();
  });

  test("Without the security check a question is kept and the person is told", async () => {
    let token = "";
    const capture = completedFetchCapture();
    globalThis.fetch = capture.fetchImpl;
    const chat = await openChat({
      isBoxShown: () => true,
      takeSecurityToken: () => Promise.resolve(token),
      turnstileRequired: true,
    });
    const reminder = "Complete the security check";
    await chat.type("Plan a retreat");
    await chat.pressEnter();
    await until(isFree(chat));
    expect(capture.getRequestCount()).toBe(0);
    expect(chat.conversation()).toContain(reminder);
    expect(chat.conversation()).toContain("Plan a retreat");
    // The box is ticked, and the same question goes without being typed again.
    token = "made-up";
    await chat.press("Retry response");
    await until(() => chat.conversation().includes("Answer 1"));
    expect(chat.conversation()).not.toContain(reminder);
    expect(chat.conversation().split("Plan a retreat")).toHaveLength(2);
    // Asking again needs a new check, and says so too.
    token = "";
    await chat.press("Regenerate response");
    await until(isFree(chat));
    expect(capture.getRequestCount()).toBe(1);
    expect(chat.conversation()).toContain(reminder);
    expect(chat.conversation()).toContain("Plan a retreat");
    await chat.close();
  });
});
