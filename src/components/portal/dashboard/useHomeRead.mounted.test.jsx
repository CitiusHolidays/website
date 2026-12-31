import { afterAll, beforeAll, expect, test } from "bun:test";
import { api } from "@convex/_generated/api";
import { JSDOM } from "jsdom";
import { act } from "react";
import { until } from "../portalTestWaits";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citius.test/portal",
});
const sockets = [];

/** The far end of the client's socket: it keeps what was sent and answers when the test says so. */
class FakeSocket {
  static OPEN = 1;
  readyState = 1;
  sent = [];
  version = { identity: 0, querySet: 0, ts: "AAAAAAAAAAA=" };

  constructor() {
    sockets.push(this);
    setTimeout(() => this.onopen?.(), 0);
  }

  send(message) {
    this.sent.push(JSON.parse(message));
  }

  close() {
    this.readyState = 3;
    this.onclose?.({ code: 1000, reason: "" });
  }

  /** Every query the client asked for or let go, in order. */
  changes() {
    return this.sent
      .filter(({ type }) => type === "ModifyQuerySet")
      .flatMap(({ modifications }) => modifications)
      .map(({ queryId, type }) => `${type} ${queryId}`);
  }

  answer(modifications) {
    const last = this.sent.filter(({ type }) => type === "ModifyQuerySet").at(-1);
    const endVersion = { ...this.version, querySet: last.newVersion };
    const message = { endVersion, modifications, startVersion: this.version, type: "Transition" };
    this.version = endVersion;
    this.onmessage?.({ data: JSON.stringify(message) });
  }
}

const failed = (queryId) => ({
  errorMessage: "Function execution timed out",
  journal: null,
  logLines: [],
  queryId,
  type: "QueryFailed",
});
const updated = (queryId, value) => ({
  journal: null,
  logLines: [],
  queryId,
  type: "QueryUpdated",
  value,
});

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
});
afterAll(() => dom.window.close());

test("Trying again lets the failed query go and sends the server a new one", async () => {
  const { createRoot } = await import("react-dom/client");
  const { ConvexProvider, ConvexReactClient } = await import("convex/react");
  const { useHomeRead } = await import("./useHomeRead");
  const client = new ConvexReactClient("https://home-read-test.convex.cloud", {
    logger: false,
    webSocketConstructor: FakeSocket,
  });
  let read;
  function Probe() {
    read = useHomeRead(api.crm.dashboard.getHomeLeave, { referenceDate: "2026-12-21" }, true);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const render = () =>
    act(async () =>
      root.render(
        <ConvexProvider client={client}>
          <Probe />
        </ConvexProvider>
      )
    );
  await render();
  const [socket] = sockets;
  await until(() => socket.changes().length > 0);
  expect(socket.changes()).toEqual(["Add 0"]);

  await act(async () => socket.answer([failed(0)]));
  await until(() => read.retry);
  expect(read.data).toBeUndefined();

  await act(async () => read.retry());
  await until(() => socket.changes().length === 3);
  expect(socket.changes()).toEqual(["Add 0", "Remove 0", "Add 1"]);
  // The client still holds the old error here, and drawing again must not bring it back.
  await render();
  expect(read).toEqual({ data: undefined });

  await act(async () => socket.answer([{ queryId: 0, type: "QueryRemoved" }, updated(1, "rows")]));
  await until(() => read.data);
  expect(read).toEqual({ data: "rows" });

  await act(async () => root.unmount());
  await client.close();
});

test("It fails again, answers, then an update fails: one question for each press, and no more", async () => {
  const { createRoot } = await import("react-dom/client");
  const { ConvexProvider, ConvexReactClient } = await import("convex/react");
  const { useHomeRead } = await import("./useHomeRead");
  const client = new ConvexReactClient("https://home-read-test.convex.cloud", {
    logger: false,
    webSocketConstructor: FakeSocket,
  });
  let read;
  function Probe({ day }) {
    read = useHomeRead(
      api.crm.dashboard.getHomeLeave,
      day === "skip" ? day : { referenceDate: day },
      true
    );
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const render = (day) =>
    act(async () =>
      root.render(
        <ConvexProvider client={client}>
          <Probe day={day} />
        </ConvexProvider>
      )
    );
  const known = sockets.length;
  await render("2026-12-21");
  const socket = sockets[known];
  const asked = () => socket.changes().filter((change) => change.startsWith("Add")).length;
  await until(() => asked() === 1);

  await act(async () => socket.answer([failed(0)]));
  await until(() => read.retry);
  await act(async () => read.retry());
  await until(() => asked() === 2);
  await act(async () => socket.answer([{ queryId: 0, type: "QueryRemoved" }, failed(1)]));
  await until(() => read.retry);
  // Nothing is asked by itself, however often the home is drawn.
  await render("2026-12-21");
  await render("2026-12-21");
  expect(asked()).toBe(2);

  await act(async () => read.retry());
  await until(() => asked() === 3);
  await act(async () => socket.answer([{ queryId: 1, type: "QueryRemoved" }, updated(2, "rows")]));
  await until(() => read.data);
  await act(async () => socket.answer([failed(2)]));
  await render("2026-12-21");
  expect(read).toEqual({ data: "rows" });
  await act(async () => socket.answer([updated(2, "newer rows")]));
  await until(() => read.data === "newer rows");

  // The next day is a read of its own: it starts empty and can fail by itself.
  await render("2026-12-22");
  expect(read).toEqual({ data: undefined });
  await until(() => asked() === 4);
  await act(async () => socket.answer([{ queryId: 2, type: "QueryRemoved" }, failed(3)]));
  await until(() => read.retry);

  // Whoever may no longer open the block keeps neither its rows nor its subscription.
  await render("skip");
  expect(read).toEqual({ data: undefined });
  await until(() => socket.changes().at(-1) === "Remove 3");
  await act(async () => root.unmount());
  await client.close();
});
