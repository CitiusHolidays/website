import { afterEach, beforeEach, describe, expect, jest, mock, test } from "bun:test";
import { fetchWhenQuiet, lateCode, listShows, pageIsLeaving } from "./lateCode";

function download() {
  const waiting: { fail: () => void; finish: (code: string) => void }[] = [];
  const load = mock(
    () =>
      new Promise<string>((finish, reject) => {
        waiting.push({ fail: () => reject(new Error("offline")), finish });
      })
  );
  return { load, waiting };
}

const settled = () => new Promise((resolve) => setImmediate(resolve));

describe("Code that loads after the page", () => {
  test("Downloads once, however often it is asked for, and tells who listens", async () => {
    const { load, waiting } = download();
    const late = lateCode(load);
    const heard = mock(() => undefined);
    late.subscribe(heard);
    late.ahead();
    late.need();
    expect(load).toHaveBeenCalledTimes(1);
    expect(late.read()).toEqual({ status: "waiting" });

    waiting[0]?.finish("code");
    await settled();
    expect(late.read()).toEqual({ code: "code", status: "ready" });
    expect(heard).toHaveBeenCalledTimes(1);

    late.need();
    await late.ahead();
    expect(load).toHaveBeenCalledTimes(1);
  });

  test("A failure is shown only to a person who waits, and they can try again", async () => {
    const { load, waiting } = download();
    const late = lateCode(load);
    late.ahead();
    waiting[0]?.fail();
    await settled();
    expect(late.read().status).toBe("waiting");

    late.need();
    waiting[1]?.fail();
    await settled();
    expect(late.read().status).toBe("failed");

    late.need();
    expect(late.read().status).toBe("waiting");
    waiting[2]?.finish("code");
    await settled();
    expect(late.read().status).toBe("ready");
    expect(load).toHaveBeenCalledTimes(3);
  });

  test("A silent try does not take the message away from the person who reads it", async () => {
    const { load, waiting } = download();
    const late = lateCode(load);
    late.need();
    waiting[0]?.fail();
    await settled();
    late.ahead();
    expect(late.read().status).toBe("failed");
    waiting[1]?.fail();
    await settled();
    expect(late.read().status).toBe("failed");
    late.ahead();
    waiting[2]?.finish("code");
    await settled();
    expect(late.read().status).toBe("ready");
  });

  test("A second failure while the server answers means a new version: only a reload helps", async () => {
    const { fetch } = globalThis;
    const { load, waiting } = download();
    const late = lateCode(load);
    const failAgain = async (answer: () => Promise<Response>) => {
      Object.assign(globalThis, { fetch: answer });
      late.need();
      waiting.at(-1)?.fail();
      await settled();
      return late.read();
    };
    const offline = () => Promise.reject(new Error("offline"));
    const online = () => Promise.resolve(new Response());
    expect(await failAgain(online)).toEqual({ outdated: false, status: "failed" });
    expect(await failAgain(offline)).toEqual({ outdated: false, status: "failed" });
    expect(await failAgain(online)).toEqual({ outdated: true, status: "failed" });
    await expect(
      Promise.all([late.load(), settled().then(() => waiting.at(-1)?.fail())])
    ).rejects.toThrow("Copy what you typed, then reload the page");
    Object.assign(globalThis, { fetch });
  });

  test("A failure while fetching ahead is shown once someone waits for that same download", async () => {
    const { load, waiting } = download();
    const late = lateCode(load);
    late.ahead();
    late.need();
    waiting[0]?.fail();
    await settled();
    expect(late.read().status).toBe("failed");
  });
});

describe("Fetching ahead", () => {
  const { navigator, window } = globalThis;
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
    Object.assign(globalThis, { window });
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: navigator });
  });

  function inBrowser(saveData: boolean) {
    const idle: (() => void)[] = [];
    Object.assign(globalThis, {
      window: { requestIdleCallback: (run: () => void) => idle.push(run) },
    });
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: { connection: { saveData } },
    });
    return idle;
  }

  test("Waits for a quiet page, then takes one piece at a time", async () => {
    const idle = inBrowser(false);
    const first = download();
    const second = download();
    fetchWhenQuiet(lateCode(first.load));
    fetchWhenQuiet(lateCode(second.load));
    jest.advanceTimersByTime(1999);
    expect(idle).toHaveLength(0);
    jest.advanceTimersByTime(1);
    expect(idle).toHaveLength(1);
    idle.shift()?.();
    expect(first.load).toHaveBeenCalledTimes(1);
    expect(second.load).not.toHaveBeenCalled();
    first.waiting[0]?.finish("code");
    await settled();
    idle.shift()?.();
    expect(second.load).toHaveBeenCalledTimes(1);
    second.waiting[0]?.finish("code");
    await settled();
  });

  test("What the page's own controls open comes with its list; the rest still waits", async () => {
    const idle = inBrowser(false);
    const palette = download();
    const otherPage = download();
    const gone = download();
    const stopOther = fetchWhenQuiet(lateCode(otherPage.load));
    fetchWhenQuiet(lateCode(gone.load), { withList: true })();
    fetchWhenQuiet(lateCode(palette.load), { withList: true });
    listShows();
    listShows();
    jest.advanceTimersByTime(499);
    expect(idle).toHaveLength(0);
    jest.advanceTimersByTime(1);
    expect(idle).toHaveLength(1);
    idle.shift()?.();
    expect(palette.load).toHaveBeenCalledTimes(1);
    palette.waiting[0]?.finish("code");
    await settled();
    expect(idle).toHaveLength(0);
    expect(otherPage.load).not.toHaveBeenCalled();
    expect(gone.load).not.toHaveBeenCalled();
    stopOther();
  });

  test("A page asked for right after the list goes first", () => {
    const idle = inBrowser(false);
    const palette = download();
    const stop = fetchWhenQuiet(lateCode(palette.load), { withList: true });
    listShows();
    pageIsLeaving();
    jest.advanceTimersByTime(600);
    expect(idle).toHaveLength(0);
    stop();
  });

  test("Fetches nothing for a person who saves data, or whose page has gone", () => {
    const idle = inBrowser(true);
    const { load } = download();
    fetchWhenQuiet(lateCode(load));
    const gone = inBrowser(false);
    fetchWhenQuiet(lateCode(load))();
    jest.advanceTimersByTime(2100);
    expect([...idle, ...gone]).toHaveLength(0);
    expect(load).not.toHaveBeenCalled();
  });
});
