import { describe, expect, test } from "bun:test";
import { messagesToSend } from "./chatbotStream";
import { boundStoredMessages } from "./useChatbotConversation";

describe("Chat history persistence bounds", () => {
  test("Keeps only the most recent messages and caps part text", () => {
    const messages = Array.from({ length: 24 }, (_, index) => ({
      id: `message-${index}`,
      parts: [{ id: `part-${index}`, text: "x".repeat(100), type: "text" }],
      role: index % 2 === 0 ? "user" : "assistant",
    }));

    const bounded = boundStoredMessages(messages);

    expect(bounded).toHaveLength(20);
    expect(bounded[0]?.id).toBe("message-4");
    expect(bounded.at(-1)?.id).toBe("message-23");
    expect(bounded.every((message) => message.parts[0].text.length <= 8000)).toBe(true);
    expect(JSON.stringify(bounded).length).toBeLessThanOrEqual(96_000);

    const longMessage = boundStoredMessages([
      {
        id: "long-message",
        parts: [{ id: "long-part", text: "x".repeat(12_000), type: "text" }],
        role: "assistant",
      },
    ]);
    expect(longMessage[0]?.parts[0].text).toHaveLength(8000);
  });

  test("Keeps words and errors, and drops the tool and progress parts older chats hold", () => {
    const parts = ["tool", "status", "reasoning", "text", "error"].map((type) => ({
      id: type,
      text: type,
      type,
    }));
    expect(
      boundStoredMessages([{ id: "old", parts, role: "assistant" }])[0].parts.map(({ id }) => id)
    ).toEqual(["text", "error"]);
  });
});

describe("What a question sends to the server", () => {
  const conversation = (count, text = "hi") =>
    Array.from({ length: count }, (_, index) => ({
      id: `message-${index}`,
      parts: [
        { id: `tool-${index}`, type: "tool-citius" },
        { id: `part-${index}`, text, type: "text" },
      ],
      role: index % 2 === 0 ? "user" : "assistant",
      terminalState: "complete",
    }));
  test("Keeps the half answer when asking for the rest of it", () => {
    const half = { id: "half", parts: [{ text: "Goa is", type: "text" }], role: "assistant" };
    const sent = messagesToSend([...conversation(21), half]);
    expect(sent.length).toBeLessThanOrEqual(20);
    expect(sent[0].role).toBe("user");
    expect(sent.at(-1).id).toBe("half");
  });

  test("Keeps the end of a very long half answer, where the rest goes on", () => {
    const long = "a".repeat(4000) + "b".repeat(400);
    const half = { id: "half", parts: [{ text: long, type: "text" }], role: "assistant" };
    const [, sent] = messagesToSend([...conversation(1), half]);
    expect(sent.parts[0].text).toBe(long.slice(-4000));
    const [, older] = messagesToSend([...conversation(1), half, ...conversation(1)]);
    expect(older.parts[0].text).toBe(long.slice(0, 4000));
  });

  const sentIds = (messages) => messagesToSend(messages).map(({ id }) => id);

  test("sends a short conversation whole, as plain text", () => {
    expect(messagesToSend(conversation(1))).toEqual([
      { id: "message-0", parts: [{ text: "hi", type: "text" }], role: "user" },
    ]);
    expect(sentIds(conversation(19))).toHaveLength(19);
  });

  test("keeps the 11th question and later ones within 20 messages, from a question on", () => {
    const sent = messagesToSend(conversation(21));
    expect(sent).toHaveLength(19);
    expect(sent[0]).toMatchObject({ id: "message-2", role: "user" });
    expect(sent.at(-1).id).toBe("message-20");
    expect(sentIds(conversation(61)).at(-1)).toBe("message-60");
  });

  test("fits long answers in any script into the 64 KB the server reads", () => {
    const sent = messagesToSend(conversation(21, "यात्रा ".repeat(1000)));
    expect(new TextEncoder().encode(JSON.stringify(sent)).length).toBeLessThan(60 * 1024);
    expect(sent[0].role).toBe("user");
    expect(sent.at(-1).id).toBe("message-20");
  });
});
