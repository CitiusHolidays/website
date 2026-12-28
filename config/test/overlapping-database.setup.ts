import { setImmediate as nextTurn } from "node:timers";
import { convexTest } from "convex-test";

/**
 * The live database answers after a save has done everything it can without it, so calls started
 * together all look before any of them writes. convex-test answers in the same turn, where a quick
 * one can finish before a slower one has looked, which hides that they collide. Here every database
 * call waits for the next turn of the event loop first.
 *
 * Node's own setImmediate is kept from before any test installs a fake clock.
 */
const answerLater = nextTurn;

interface Syscalls {
  asyncSyscall: (op: string, args: string) => Promise<string>;
}

// The first database makes convex-test install its global, which reads the running test's own.
convexTest({ modules: { "./_generated/api.js": () => Promise.resolve({}) } });
declare global {
  var Convex: Syscalls;
}
const live = globalThis.Convex;
const installed = Symbol.for("citius.overlappingDatabaseSetupInstalled");
if (!Reflect.has(live, installed)) {
  const answerAtOnce = Object.getOwnPropertyDescriptor(live, "asyncSyscall");
  if (!answerAtOnce?.get) {
    throw new Error(
      "convex-test no longer exposes asyncSyscall as a getter: update this setup file"
    );
  }
  Object.defineProperty(live, "asyncSyscall", {
    ...answerAtOnce,
    configurable: true,
    get() {
      const call: Syscalls["asyncSyscall"] = answerAtOnce.get?.call(live);
      return async (op: string, args: string) => {
        await new Promise<void>((resolve) => {
          answerLater(resolve);
        });
        return call(op, args);
      };
    },
  });
  Object.defineProperty(live, installed, { value: true });
}
