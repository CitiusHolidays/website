import { fromAny } from "@total-typescript/shoehorn";

interface ConvexGlobal {
  Convex: { asyncSyscall: (op: string, args: string) => Promise<string> };
}

/**
 * The deployed runtime answers all the database calls that are waiting together, so parallel
 * work runs in step. The test database answers each one at once, which hides lost updates.
 */
export function answerDatabaseCallsTogether() {
  // SAFETY: convex-test installs this runtime object before a test starts.
  const runtime = fromAny<ConvexGlobal, unknown>(globalThis);
  const instant = runtime.Convex;
  runtime.Convex = Object.create(instant, {
    asyncSyscall: {
      value: async (op: string, args: string) => {
        await new Promise((resolve) => setImmediate(resolve));
        return await instant.asyncSyscall(op, args);
      },
    },
  });
  return () => {
    runtime.Convex = instant;
  };
}
