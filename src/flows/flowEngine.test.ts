import { describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { api } from "@convex/_generated/api";
import type { StaffRole } from "@convex/crm/lib";
import schema from "@convex/schema";
import { modules } from "@convex/test.setup";
import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { fromAny } from "@total-typescript/shoehorn";
import { type FunctionReference, getFunctionName } from "convex/server";
import type { Value } from "convex/values";
import { convexTest } from "convex-test";
import { Window as HappyWindow } from "happy-dom";
import { isRuntimeObject, isRuntimeString } from "@/lib/runtimeValues";
import { runChild } from "../../test-helpers/runChild";
import { installHappyDom } from "./browserGaps";
import { answerDatabaseCallsTogether, connectFlowBackend } from "./flowBackend";
import {
  closeBloodBrowserHost,
  ensureBloodBrowserHost,
  openBloodBrowserPage,
} from "./flowBloodBrowser";
import { type FlowNetworkWindow, installFlowNetworkGuard } from "./flowNetworkGuard";
import { openOffice } from "./flowOffice";
import { type FlowClock, openPage } from "./flowPage";
import { resolvePortalRoute } from "./flowPortalRouting";
import { configureFlowRuntime } from "./flowRuntime";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const nativeNodeFetch = globalThis.fetch.bind(globalThis);

interface Deferred {
  promise: Promise<void>;
  resolve: () => void;
}

function createDeferred(): Deferred {
  let finishWait: () => void = () => undefined;
  const promise = new Promise<void>((settle) => {
    finishWait = settle;
  });
  return { promise, resolve: finishWait };
}

async function waitFor(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 1000 && !predicate(); attempt += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: Interleaving two live backend connections deterministically.
    await new Promise<void>((resolveTick) => setImmediate(resolveTick));
  }
  if (!predicate()) {
    throw new Error("Timed out waiting for an interleaved flow backend call.");
  }
}

interface SimpleBackendHandle {
  action: (reference: FunctionReference<"action">, args: Record<string, Value>) => Promise<Value>;
  mutation: (
    reference: FunctionReference<"mutation">,
    args: Record<string, Value>
  ) => Promise<Value>;
  query: (reference: FunctionReference<"query">, args: Record<string, Value>) => Promise<Value>;
}

function gatedHandle(
  person: ReturnType<ReturnType<typeof convexTest>["withIdentity"]>,
  onQuery?: (name: string) => Promise<void>
): SimpleBackendHandle {
  return {
    action: (reference, args) => person.action(reference, args),
    mutation: (reference, args) => person.mutation(reference, args),
    query: async (reference, args) => {
      await onQuery?.(getFunctionName(reference));
      return await person.query(reference, args);
    },
  };
}

const ADMIN_ROLES: StaffRole[] = ["Admin"];
const ADMIN_STAFF = {
  active: true,
  authUserId: "https://auth.citius.test|admin",
  createdAt: 1,
  email: "admin@citius.test",
  emailNormalized: "admin@citius.test",
  name: "admin",
  roles: ADMIN_ROLES,
  updatedAt: 1,
};

interface ConvexRuntimeHolder {
  Convex: { asyncSyscall: (op: string, args: string) => Promise<string> };
}

/**
 * A clock that moves only while the engine waits, from one thing that is due to the next, and a process that works for a
 * set share of it. How fast the machine is does not come into it.
 */
function ownClock(shareOfTime: number) {
  let now = 0;
  const due = new Set<{ at: number; done: () => void }>();
  const later = (ms: number, done: () => void) => {
    const entry = { at: now + ms, done };
    due.add(entry);
    return () => {
      due.delete(entry);
    };
  };
  const clock: FlowClock = {
    now: () => now,
    wait: (ms, done) => {
      let isWaiting = true;
      const stop = later(ms, () => {
        isWaiting = false;
        done();
      });
      const step = () => {
        const [next] = [...due].sort((one, other) => one.at - other.at);
        if (isWaiting && next) {
          now = Math.max(now, next.at);
          due.delete(next);
          next.done();
          setImmediate(step);
        }
      };
      // The page first does what it can by itself.
      setImmediate(step);
      return () => {
        isWaiting = false;
        stop();
      };
    },
    worked: () => now * shareOfTime,
  };
  const rest = () => {
    for (const { done } of due) {
      done();
    }
  };
  return { clock, later, rest };
}

describe("Flow engine hardening (F1, F3, F4)", () => {
  test("F1: overlapping FIFO answerDatabaseCallsTogether wrappers restore cleanly and catch concurrent lost updates", async () => {
    const backend = convexTest({ modules, schema });
    rateLimiterTest.register(backend);
    const holder = fromAny<ConvexRuntimeHolder, typeof globalThis>(globalThis);
    const original = holder.Convex;

    const releaseA = answerDatabaseCallsTogether();
    const wrappedOnce = holder.Convex;
    expect(wrappedOnce).not.toBe(original);

    const releaseB = answerDatabaseCallsTogether();
    expect(holder.Convex).toBe(wrappedOnce);

    // FIFO release: closing A while B is still active must keep the wrapper installed.
    releaseA();
    releaseA(); // Idempotent double-release must not underflow depth.
    expect(holder.Convex).toBe(wrappedOnce);

    // While B is active, concurrent read-then-insert must interleave on the shared setImmediate wave.
    const insertedCount = await backend.run(async (ctx) => {
      async function upsertWithDelay(extraMicrotasks: number) {
        for (let i = 0; i < extraMicrotasks; i += 1) {
          // biome-ignore lint/performance/noAwaitInLoops: Staggers microtask depth between parallel branches.
          await Promise.resolve();
        }
        const existing = await ctx.db
          .query("staffUsers")
          .withIndex("by_authUserId", (q) => q.eq("authUserId", "https://auth.citius.test|race"))
          .collect();
        if (existing.length === 0) {
          await ctx.db.insert("staffUsers", {
            active: true,
            authUserId: "https://auth.citius.test|race",
            createdAt: 1,
            email: "race@citius.test",
            emailNormalized: "race@citius.test",
            name: "race",
            roles: ["Admin"],
            updatedAt: 1,
          });
        }
      }
      await Promise.all([upsertWithDelay(0), upsertWithDelay(4)]);
      return (
        await ctx.db
          .query("staffUsers")
          .withIndex("by_authUserId", (q) => q.eq("authUserId", "https://auth.citius.test|race"))
          .collect()
      ).length;
    });
    expect(insertedCount).toBe(2);

    releaseB();
    expect(holder.Convex).toBe(original);
  });

  test("F3 & F4: table-level invalidation skips disjoint subscriptions and watchPaginatedQuery loads pages", async () => {
    const backend = convexTest({ modules, schema });
    rateLimiterTest.register(backend);
    const release = answerDatabaseCallsTogether();
    try {
      await backend.run((ctx) =>
        ctx.db.insert("staffUsers", {
          active: true,
          authUserId: "https://auth.citius.test|admin",
          createdAt: 1,
          email: "admin@citius.test",
          emailNormalized: "admin@citius.test",
          name: "admin",
          roles: ["Admin"],
          updatedAt: 1,
        })
      );
      const person = backend.withIdentity({
        subject: "admin",
        tokenIdentifier: "https://auth.citius.test|admin",
      });
      const connected = connectFlowBackend(person);

      // Subscribe to getMyPortalAccess (reads authIdentityLinks + staffUsers)
      let accessUpdates = 0;
      const accessWatch = connected.client.watchQuery(api.crm.staff.getMyPortalAccess, {});
      const unsubAccess = accessWatch.onUpdate(() => {
        accessUpdates += 1;
      });
      await connected.whenIdle();
      expect(accessUpdates).toBeGreaterThanOrEqual(1);

      // Subscribe via watchPaginatedQuery to queries listPage
      let paginatedUpdates = 0;
      const paginatedWatch = connected.watchPaginatedQuery(
        api.crm.queries.listPage,
        {},
        { initialNumItems: 10 }
      );
      const unsubPaginated = paginatedWatch.onUpdate(() => {
        paginatedUpdates += 1;
      });
      await connected.whenIdle();
      expect(paginatedUpdates).toBeGreaterThanOrEqual(1);
      const paginatedState = paginatedWatch.localQueryResult();
      expect(paginatedState).toBeDefined();
      expect(Array.isArray(paginatedState?.results)).toBe(true);

      // Mutation writing only to `dropdownOptions` / unrelated table via client.mutation or
      // creating a query should invalidate queries without re-running unrelated reads.
      const beforeStats = connected.stats();
      await connected.client.mutation(api.crm.queries.create, {
        clientName: "Table Test Co",
        paxCount: 4,
        queryType: "MICE",
        travelType: "Domestic Travel",
      });
      const afterStats = connected.stats();
      expect(afterStats.queriesSkipped).toBeGreaterThanOrEqual(beforeStats.queriesSkipped + 1);

      unsubAccess();
      unsubPaginated();
    } finally {
      release();
    }
  });

  test("F4: resolvePortalRoute maps static and detail routes for PathParamsContext and dynamic view switching", () => {
    expect(resolvePortalRoute("/portal", "accounts-job-cards")).toEqual({
      params: {},
      view: "dashboard",
    });
    expect(resolvePortalRoute("/portal/accounts/job-cards", "dashboard")).toEqual({
      params: {},
      view: "accounts-job-cards",
    });
    expect(resolvePortalRoute("/portal/queries/q_123", "dashboard")).toEqual({
      params: { id: "q_123" },
      view: "queries",
    });
    expect(resolvePortalRoute("/portal/job-cards/jc_456/", "dashboard")).toEqual({
      params: { id: "jc_456" },
      view: "job-cards",
    });
    expect(resolvePortalRoute("/portal/custom-unknown", "approvals")).toEqual({
      params: {},
      view: "approvals",
    });
  });

  test("F5: settled() honors its deadline and reports recorded backend failures instead of hanging", async () => {
    installHappyDom();
    const neverResolves = new Promise<never>(() => undefined);
    const hungBackend = {
      action: () => neverResolves,
      mutation: () => neverResolves,
      query: () => neverResolves,
    };
    const connected = connectFlowBackend(hungBackend);
    connected.failures.push({ message: "Simulated timeout cause", name: "crm/queries:listPage" });
    // Keep one pending call in flight so `backend.idle()` stays false until the deadline expires.
    connected.client.query(api.crm.staff.getMyPortalAccess, {}).catch(() => undefined);

    await expect(
      openPage({
        access: {},
        address: "/portal/accounts/job-cards",
        backend: connected,
        deadlineMs: 60,
        view: "accounts-job-cards",
      })
    ).rejects.toThrow("The screen did not settle.");
  });

  test("A page that hangs fails at its limit, and one on a starved machine gets the time it needs", async () => {
    installHappyDom();
    const openWith = async (answersAfter: number, shareOfTime: number) => {
      const { clock, later, rest } = ownClock(shareOfTime);
      const answer = () =>
        new Promise<null>((answered) => {
          later(answersAfter, () => answered(null));
        });
      const connected = connectFlowBackend({ action: answer, mutation: answer, query: answer });
      connected.client.query(api.crm.staff.getMyPortalAccess, {}).catch(() => undefined);
      try {
        return await openPage({
          access: {},
          address: "/portal/accounts/job-cards",
          backend: connected,
          clock,
          deadlineMs: 100,
          view: "accounts-job-cards",
        });
      } finally {
        // No answer stays away for good.
        rest();
      }
    };
    // The process stands still: nothing worked while 100 ms passed.
    await expect(openWith(400, 0)).rejects.toThrow("The screen did not settle.");
    // It worked a tenth of the time, all that a busy machine gave it, so 400 ms are 40 ms of work.
    const page = await openWith(400, 0.1);
    page.close();
    // It never stops working: that is no slow machine.
    await expect(openWith(4000, 1)).rejects.toThrow("The screen did not settle.");
  });
});

describe("Flow engine round 2 fixes (B1, B2, B3, B5, Q1)", () => {
  test("A read that is asked for again while an earlier one is put away still hears of changes", async () => {
    const backend = convexTest({ modules, schema });
    rateLimiterTest.register(backend);
    await backend.run((ctx) => ctx.db.insert("staffUsers", ADMIN_STAFF));
    const { client, whenIdle } = connectFlowBackend(
      backend.withIdentity({
        subject: "admin",
        tokenIdentifier: "https://auth.citius.test|admin",
      })
    );
    const watch = () =>
      client.watchQuery(api.crm.queries.listPage, {
        paginationOpts: { cursor: null, numItems: 10 },
      });
    // Two parts of a page let go of the same read, and a third one asks for it in between.
    let changes = 0;
    watch().onUpdate(() => undefined)();
    const askedAgain = new Promise<void>((done) => {
      setTimeout(() => {
        watch().onUpdate(() => {
          changes += 1;
        });
        done();
      }, 0);
    });
    watch().onUpdate(() => undefined)();
    await askedAgain;
    await new Promise((done) => setTimeout(done, 5));
    await whenIdle();
    const before = changes;
    await client.mutation(api.crm.queries.create, {
      clientName: "Asked Again Co",
      paxCount: 4,
      queryType: "MICE",
      travelType: "Domestic Travel",
    });
    expect(watch().localQueryResult()?.page).toHaveLength(1);
    expect(changes).toBe(before + 1);
  });

  test("B1: interleaved connections keep per-connection read tracking and invalidate after create", async () => {
    const backend = convexTest({ modules, schema });
    rateLimiterTest.register(backend);
    const release = answerDatabaseCallsTogether();
    const gateA = createDeferred();
    const gateB = createDeferred();
    let enteredA = false;
    let enteredB = false;
    let unsubA: (() => void) | undefined;
    let unsubB: (() => void) | undefined;
    try {
      await backend.run((ctx) => ctx.db.insert("staffUsers", ADMIN_STAFF));
      const person = backend.withIdentity({
        subject: "admin",
        tokenIdentifier: "https://auth.citius.test|admin",
      });
      const listPageName = getFunctionName(api.crm.queries.listPage);

      const connA = connectFlowBackend(
        gatedHandle(person, async (name) => {
          if (name === listPageName) {
            enteredA = true;
            await gateA.promise;
          }
        })
      );
      const connB = connectFlowBackend(
        gatedHandle(person, async () => {
          enteredB = true;
          await gateB.promise;
        })
      );

      const accessWatch = connB.client.watchQuery(api.crm.staff.getMyPortalAccess, {});
      unsubB = accessWatch.onUpdate(() => undefined);
      await waitFor(() => enteredB);

      const paginatedWatch = connA.watchPaginatedQuery(
        api.crm.queries.listPage,
        {},
        { initialNumItems: 10 }
      );
      unsubA = paginatedWatch.onUpdate(() => undefined);
      await waitFor(() => enteredA);

      gateB.resolve();
      await connB.whenIdle();
      gateA.resolve();
      await connA.whenIdle();

      const before = paginatedWatch.localQueryResult();
      expect(before.results.length).toBe(0);
      const skippedBefore = connA.stats().queriesSkipped;

      await connA.client.mutation(api.crm.queries.create, {
        clientName: "Concurrent Co",
        paxCount: 4,
        queryType: "MICE",
        travelType: "Domestic Travel",
      });

      const after = paginatedWatch.localQueryResult();
      expect(after.results.length).toBe(1);
      expect(connA.stats().queriesSkipped).toBe(skippedBefore);
    } finally {
      gateA.resolve();
      gateB.resolve();
      unsubA?.();
      unsubB?.();
      release();
    }
  });

  test("B1: waitBatchImmediate still catches lost updates while another connection holds a query", async () => {
    const backend = convexTest({ modules, schema });
    rateLimiterTest.register(backend);
    const release = answerDatabaseCallsTogether();
    const gate = createDeferred();
    let entered = false;
    let unsub: (() => void) | undefined;
    let connB: ReturnType<typeof connectFlowBackend> | undefined;
    try {
      await backend.run((ctx) => ctx.db.insert("staffUsers", ADMIN_STAFF));
      const person = backend.withIdentity({
        subject: "admin",
        tokenIdentifier: "https://auth.citius.test|admin",
      });
      connB = connectFlowBackend(
        gatedHandle(person, async () => {
          entered = true;
          await gate.promise;
        })
      );
      const accessWatch = connB.client.watchQuery(api.crm.staff.getMyPortalAccess, {});
      unsub = accessWatch.onUpdate(() => undefined);
      await waitFor(() => entered);

      const insertedCount = await backend.run(async (ctx) => {
        async function upsertWithDelay(extraMicrotasks: number) {
          for (let i = 0; i < extraMicrotasks; i += 1) {
            // biome-ignore lint/performance/noAwaitInLoops: Staggers microtask depth between parallel branches.
            await Promise.resolve();
          }
          const existing = await ctx.db
            .query("staffUsers")
            .withIndex("by_authUserId", (q) => q.eq("authUserId", "https://auth.citius.test|race"))
            .collect();
          if (existing.length === 0) {
            await ctx.db.insert("staffUsers", {
              active: true,
              authUserId: "https://auth.citius.test|race",
              createdAt: 1,
              email: "race@citius.test",
              emailNormalized: "race@citius.test",
              name: "race",
              roles: ["Admin"],
              updatedAt: 1,
            });
          }
        }
        await Promise.all([upsertWithDelay(0), upsertWithDelay(15)]);
        return (
          await ctx.db
            .query("staffUsers")
            .withIndex("by_authUserId", (q) => q.eq("authUserId", "https://auth.citius.test|race"))
            .collect()
        ).length;
      });
      expect(insertedCount).toBe(2);
    } finally {
      gate.resolve();
      unsub?.();
      if (connB) {
        await connB.whenIdle();
      }
      release();
    }
  });

  test("B2: bad flow filter exits non-zero quickly with no lingering worker processes", async () => {
    const started = performance.now();
    // Its own process group holds this run and every worker it starts, and none of another run's.
    const run = spawn("bun", [join(ROOT, "scripts/run-flows.ts"), "--filter", "__no_such_flow__"], {
      cwd: ROOT,
      detached: true,
      killSignal: "SIGKILL",
      stdio: ["ignore", "ignore", "pipe"],
      timeout: 15_000,
    });
    let stderr = "";
    run.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      stderr += chunk;
    });
    const [status] = await once(run, "close");
    const elapsedMs = performance.now() - started;
    expect(status).toBe(1);
    expect(elapsedMs).toBeLessThan(15_000);
    expect(stderr).toContain("No flows matched filter");
    const group = String(run.pid);
    const lingering = await runChild("pgrep", ["-g", group, "-fl", "flow-worker.ts"], {
      cwd: ROOT,
    });
    expect(lingering.stdout.trim()).toBe("");
  }, 20_000);

  test("B3: network guard refuses external fetch/XHR/WebSocket with zero external hits while same-origin RPC works", async () => {
    const originHits: string[] = [];
    let externalHits = 0;
    const originServer = createServer((req, res) => {
      originHits.push(req.url ?? "");
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("ok");
    });
    const externalServer = createServer((_req, res) => {
      externalHits += 1;
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("LEAKED");
    });
    const listen = (server: ReturnType<typeof createServer>) =>
      new Promise<number>((resolveListen) => {
        server.listen(0, "127.0.0.1", () => {
          const address = server.address();
          const port = address && isRuntimeObject(address) ? address.port : 0;
          resolveListen(port);
        });
      });
    const originPort = await listen(originServer);
    const externalPort = await listen(externalServer);
    const originUrl = `http://127.0.0.1:${originPort}/__flow/p1/portal/accounts/job-cards`;
    const hw = new HappyWindow({ url: originUrl });
    try {
      const windowLike = fromAny<FlowNetworkWindow, HappyWindow>(hw);
      const flowFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        let raw = "";
        if (isRuntimeString(input)) {
          raw = input;
        } else if ("href" in input) {
          raw = input.href;
        } else {
          raw = input.url;
        }
        const resolved = new URL(raw, originUrl).href;
        return await nativeNodeFetch(resolved, init);
      };
      windowLike.fetch = flowFetch;
      installFlowNetworkGuard(windowLike);

      await expect(
        windowLike.fetch(`http://127.0.0.1:${externalPort}/external-leak`)
      ).rejects.toThrow("A flow may not reach");
      const sameOrigin = await windowLike.fetch("/__rpc?pageId=p1", {
        body: "{}",
        method: "POST",
      });
      expect(sameOrigin.status).toBe(200);
      expect(await sameOrigin.text()).toBe("ok");

      const xhr = new windowLike.XMLHttpRequest();
      expect(() => xhr.open("GET", `http://127.0.0.1:${externalPort}/xhr-leak`)).toThrow(
        "A flow may not reach"
      );
      expect(() => xhr.open("GET", "/__rpc?pageId=p1")).not.toThrow();
      expect(() => new windowLike.WebSocket(`ws://127.0.0.1:${externalPort}/ws`)).toThrow(
        "A flow may not reach"
      );

      expect(externalHits).toBe(0);
      expect(originHits).toContain("/__rpc?pageId=p1");
    } finally {
      await new Promise<void>((resolveClose) => originServer.close(() => resolveClose()));
      await new Promise<void>((resolveClose) => externalServer.close(() => resolveClose()));
    }
  });

  test("B5: reuseRoot openPage failure clears DOM and shared root so the next page succeeds", async () => {
    installHappyDom();
    configureFlowRuntime({ mode: "memory", reuseRoot: true });
    document.body.innerHTML = "";
    const neverResolves = new Promise<never>(() => undefined);
    const hungBackend = {
      action: () => neverResolves,
      mutation: () => neverResolves,
      query: () => neverResolves,
    };
    const hung = connectFlowBackend(hungBackend);
    hung.client.query(api.crm.staff.getMyPortalAccess, {}).catch(() => undefined);
    try {
      await expect(
        openPage({
          access: {},
          address: "/portal/accounts/job-cards",
          backend: hung,
          deadlineMs: 60,
          view: "accounts-job-cards",
        })
      ).rejects.toThrow("The screen did not settle.");
      expect(document.body.innerHTML).toBe("");
      expect(document.body.children.length).toBe(0);

      const backend = convexTest({ modules, schema });
      rateLimiterTest.register(backend);
      const release = answerDatabaseCallsTogether();
      try {
        await backend.run((ctx) => ctx.db.insert("staffUsers", ADMIN_STAFF));
        const person = backend.withIdentity({
          subject: "admin",
          tokenIdentifier: "https://auth.citius.test|admin",
        });
        const access = await person.query(api.crm.staff.getMyPortalAccess, {});
        const connected = connectFlowBackend(person);
        const page = await openPage({
          access,
          address: "/portal",
          backend: connected,
          deadlineMs: 5000,
          view: "dashboard",
        });
        await waitFor(() => (document.body.textContent?.length ?? 0) > 0);
        expect(document.body.textContent?.length ?? 0).toBeGreaterThan(0);
        page.close();
        expect(document.body.textContent).toBe("");
        expect(document.body.querySelector('[role="dialog"]')).toBeNull();
        for (const child of document.body.children) {
          expect(child.childNodes.length).toBe(0);
        }
      } finally {
        release();
      }
    } finally {
      document.body.innerHTML = "";
      configureFlowRuntime({ mode: "memory", reuseRoot: false });
    }
  });

  test("Q1: closing one overlapping office keeps sibling office timers until the last closes", async () => {
    installHappyDom();
    configureFlowRuntime({ mode: "memory", reuseRoot: false });
    const officeA = openOffice();
    const officeB = openOffice();
    let timerFired = false;
    setTimeout(() => {
      timerFired = true;
    }, 25);
    officeA.close();
    await new Promise<void>((resolveWait) => setTimeout(resolveWait, 70));
    expect(timerFired).toBe(true);

    let leftoverFired = false;
    setTimeout(() => {
      leftoverFired = true;
    }, 40);
    officeB.close();
    await new Promise<void>((resolveWait) => setTimeout(resolveWait, 80));
    expect(leftoverFired).toBe(false);
  });

  test("B5: blood-browser startup and page failures clean up processes, servers, sessions, and targets", async () => {
    installHappyDom();
    const attachHarness = writeFakeBloodBrowser("attach-error");
    const settleHarness = writeFakeBloodBrowser("settle-timeout");
    const badHarness = writeFakeBloodBrowser("bad-ws");
    const bundleHarness = writeFakeBloodBrowser("attach-error");
    const buildStub = () =>
      Promise.resolve({
        assets: new Map<string, { bytes: Uint8Array; contentType: string }>(),
        css: "",
        js: "export {};",
      });
    const dummyBackend = connectFlowBackend({
      action: () => Promise.resolve(undefined),
      mutation: () => Promise.resolve(undefined),
      query: () => Promise.resolve(undefined),
    });
    try {
      configureFlowRuntime({
        bloodBrowserBin: bundleHarness.script,
        mode: "blood",
        reuseRoot: false,
      });
      await expect(
        ensureBloodBrowserHost(() => Promise.reject(new Error("Simulated bundle failure")))
      ).rejects.toThrow("Simulated bundle failure");
      expect(processAlive(readPid(bundleHarness.pidFile))).toBe(false);

      configureFlowRuntime({ bloodBrowserBin: badHarness.script });
      await expect(ensureBloodBrowserHost(buildStub)).rejects.toThrow("Failed to connect");
      expect(processAlive(readPid(badHarness.pidFile))).toBe(false);

      configureFlowRuntime({ bloodBrowserBin: attachHarness.script });
      const attachHost = await ensureBloodBrowserHost(buildStub);
      await expect(
        openBloodBrowserPage({
          access: {},
          address: "/portal/accounts/job-cards",
          backend: dummyBackend,
          deadlineMs: 200,
          view: "accounts-job-cards",
        })
      ).rejects.toThrow("attach failed");
      expect(attachHost.sessions.size).toBe(0);
      expect(
        readFakeLog(attachHarness.logFile).some((e) => e.method === "Target.closeTarget")
      ).toBe(true);
      await closeBloodBrowserHost();
      expect(processAlive(readPid(attachHarness.pidFile))).toBe(false);

      configureFlowRuntime({ bloodBrowserBin: settleHarness.script });
      const settleHost = await ensureBloodBrowserHost(buildStub);
      await expect(
        openBloodBrowserPage({
          access: {},
          address: "/portal/accounts/job-cards",
          backend: dummyBackend,
          deadlineMs: 80,
          view: "accounts-job-cards",
        })
      ).rejects.toThrow("The screen did not settle");
      expect(settleHost.sessions.size).toBe(0);
      expect(
        readFakeLog(settleHarness.logFile).some((e) => e.method === "Target.closeTarget")
      ).toBe(true);
      await closeBloodBrowserHost();
      expect(processAlive(readPid(settleHarness.pidFile))).toBe(false);
    } finally {
      await closeBloodBrowserHost().catch(() => undefined);
      configureFlowRuntime({ bloodBrowserBin: undefined, mode: "memory", reuseRoot: false });
      rmSync(attachHarness.dir, { force: true, recursive: true });
      rmSync(settleHarness.dir, { force: true, recursive: true });
      rmSync(badHarness.dir, { force: true, recursive: true });
      rmSync(bundleHarness.dir, { force: true, recursive: true });
    }
  });
});

function writeFakeBloodBrowser(mode: "attach-error" | "bad-ws" | "settle-timeout") {
  const dir = mkdtempSync(join(tmpdir(), "flow-fake-cdp-"));
  const logFile = join(dir, "cdp.log");
  const pidFile = join(dir, "pid");
  const script = join(dir, "fake-blood-browser.ts");
  const source = [
    "#!/usr/bin/env bun",
    'import { appendFileSync, writeFileSync } from "node:fs";',
    `const MODE = ${JSON.stringify(mode)};`,
    `const LOG = ${JSON.stringify(logFile)};`,
    `const PID = ${JSON.stringify(pidFile)};`,
    "writeFileSync(PID, String(process.pid));",
    'const log = (entry: unknown) => appendFileSync(LOG, JSON.stringify(entry) + "\\n");',
    "let targetCounter = 0;",
    "const server = Bun.serve({",
    "  port: 0,",
    '  hostname: "127.0.0.1",',
    "  fetch(req, srv) {",
    '    return srv.upgrade(req) ? undefined : new Response("ok");',
    "  },",
    "  websocket: {",
    "    open() {},",
    "    message(ws, raw) {",
    "      let message: { id?: number; method?: string; params?: unknown };",
    "      try {",
    "        message = JSON.parse(String(raw));",
    "      } catch {",
    "        return;",
    "      }",
    "      log({ method: message.method, params: message.params });",
    "      const id = message.id;",
    "      if (id === undefined) return;",
    '      if (message.method === "Target.createTarget") {',
    "        targetCounter += 1;",
    '        ws.send(JSON.stringify({ id, result: { targetId: "target-" + targetCounter } }));',
    "        return;",
    "      }",
    '      if (message.method === "Target.attachToTarget") {',
    '        if (MODE === "attach-error") {',
    '          ws.send(JSON.stringify({ id, error: { code: -32000, message: "attach failed" } }));',
    "          return;",
    "        }",
    '        ws.send(JSON.stringify({ id, result: { sessionId: "session-1" } }));',
    "        return;",
    "      }",
    '      if (message.method === "Runtime.evaluate") {',
    "        ws.send(JSON.stringify({ id, result: { result: { value: {",
    "          bootError: null, dialogOpen: false, errs: [], idle: true,",
    '          mounted: false, screenText: "", url: "/portal"',
    "        } } } }));",
    "        return;",
    "      }",
    "      ws.send(JSON.stringify({ id, result: {} }));",
    "    },",
    "  },",
    "});",
    'const wsUrl = MODE === "bad-ws" ? "ws://127.0.0.1:1/unreachable" : "ws://127.0.0.1:" + server.port + "/devtools/browser";',
    'process.stderr.write(wsUrl + "\\n");',
  ].join("\n");
  writeFileSync(script, source, "utf8");
  chmodSync(script, 0o755);
  return { dir, logFile, pidFile, script };
}

function readPid(pidFile: string): number {
  return Number.parseInt(readFileSync(pidFile, "utf8"), 10);
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function readFakeLog(logFile: string): Array<{ method?: string; params?: unknown }> {
  if (!existsSync(logFile)) {
    return [];
  }
  return readFileSync(logFile, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      // SAFETY: writeFakeBloodBrowser writes one JSON object per line in this log.
      return JSON.parse(line) as { method?: string; params?: unknown };
    });
}
