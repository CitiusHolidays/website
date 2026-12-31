import { describe, expect, test } from "bun:test";
import { readAnswerStream } from "./uiMessageStream";

function sse(events: readonly unknown[], chunkSize = Number.POSITIVE_INFINITY) {
  const bytes = new TextEncoder().encode(
    events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("")
  );
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (let index = 0; index < bytes.length; index += chunkSize) {
        controller.enqueue(bytes.slice(index, index + chunkSize));
      }
      controller.close();
    },
  });
}

async function read(stream: ReadableStream<Uint8Array>) {
  let text = "";
  const statuses: string[] = [];
  const end = await readAnswerStream(stream, {
    onRequests: () => undefined,
    onStatus: (status) => statuses.push(status),
    onText: (delta) => {
      text += delta;
    },
  });
  return { end, statuses, text };
}

const words = (delta: string) => ({ delta, id: "answer", type: "text-delta" });

describe("Reading an answer", () => {
  test("survives chunks cut anywhere, also inside a letter", async () => {
    const stream = sse(
      [
        { data: { text: "Taking longer" }, type: "data-status" },
        words("लद्दाख "),
        words("🏔️"),
        { type: "finish" },
      ],
      5
    );
    expect(await read(stream)).toEqual({
      end: { kind: "complete" },
      statuses: ["Taking longer"],
      text: "लद्दाख 🏔️",
    });
  });

  test("tells a lost stream from a refused one", async () => {
    expect((await read(sse([words("Half")]))).end).toEqual({ kind: "lost" });
    expect((await read(sse([words("Half"), { type: "abort" }]))).end).toEqual({ kind: "lost" });
    expect((await read(sse([{ errorText: "Sorry.", type: "error" }]))).end).toEqual({
      kind: "failed",
      text: "Sorry.",
    });
  });

  test("reads any well formed event, also the last one without a blank line after it", async () => {
    const body = [
      ': a comment\nevent: message\ndata: {"type":"text-delta",\ndata: "delta":"Goa"}',
      'id: 7\r\ndata:{"type":"text-delta","delta":" is warm"}\r',
      'data: {"type":"finish"}',
    ].join("\n\n");
    const { end, text } = await read(new Response(body).body ?? sse([]));
    expect(text).toBe("Goa is warm");
    expect(end).toEqual({ kind: "complete" });
  });

  test("is done at the end of the answer, not when the server hangs up", async () => {
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      cancel() {
        cancelled = true;
      },
      start(controller) {
        controller.enqueue(new TextEncoder().encode('data: {"type":"finish"}\n\n'));
      },
    });
    expect((await read(stream)).end).toEqual({ kind: "complete" });
    expect(cancelled).toBe(false);
  });
});
