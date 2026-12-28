import { afterAll, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { act } from "react";
import { installPortalDom } from "./officeCheckIn/officeCheckInTestHarness";

const dom = installPortalDom("https://citius.test/portal/passport");
/** The starts the server was sent. While `refusing` is on, each one is lost on its way back. */
let sent = [];
let refusing = false;
let mutations;
let unmount;

beforeAll(async () => {
  mock.module("convex/react", () => ({
    useAction: (reference) => (args) => {
      if (getFunctionName(reference) !== "crm/importActions:startPassengerExport") {
        return Promise.resolve();
      }
      sent.push(args);
      return refusing
        ? Promise.reject(new Error("Connection lost"))
        : Promise.resolve({ operationId: "passengerExportOperations_1" });
    },
    useMutation: () => async () => undefined,
  }));
  mock.module("@/components/portal/useDueSoonMutation", () => ({
    useDueSoonMutation: () => async () => undefined,
  }));
  const { createRoot } = await import("react-dom/client");
  const { usePortalWorkspaceMutations } = await import("./usePortalWorkspaceMutations");
  function Probe() {
    mutations = usePortalWorkspaceMutations();
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Probe />));
  unmount = () => act(async () => root.unmount());
});
beforeEach(() => {
  sent = [];
  refusing = false;
});
afterAll(async () => {
  await unmount();
  mock.restore();
  dom.window.close();
});

const start = (over) =>
  mutations
    .startPassengerExport({
      exportKind: "passport",
      jobCardId: "jobCards_1",
      verifiedPassportsOnly: true,
      ...over,
    })
    .catch((error) => error.message);

describe("Starting an export", () => {
  test("A press repeated after a lost answer is the same command; the other choice is another", async () => {
    refusing = true;
    expect(await start()).toBe("Connection lost");
    await start();
    await start({ verifiedPassportsOnly: false });
    await start({ verifiedPassportsOnly: false });
    await start({ exportKind: "insurance" });
    const [first, again, other, otherAgain, insurance] = sent.map(({ commandId }) => commandId);
    expect(again).toBe(first);
    expect(otherAgain).toBe(other);
    expect(new Set([first, other, insurance]).size).toBe(3);
    expect(sent.map(({ verifiedPassportsOnly }) => verifiedPassportsOnly)).toEqual([
      true,
      true,
      false,
      false,
      true,
    ]);
  });

  test("Once a start is answered, the next press is a new command", async () => {
    await start({ jobCardId: "jobCards_2" });
    await start({ jobCardId: "jobCards_2" });
    expect(sent[1].commandId).not.toBe(sent[0].commandId);
  });

  test("A retry keeps the command of the run it resumes", async () => {
    await start({ commandId: "3f0a4f0e-6f1c-4c5e-9f39-0b1c2d3e4f5a" });
    expect(sent[0].commandId).toBe("3f0a4f0e-6f1c-4c5e-9f39-0b1c2d3e4f5a");
  });
});
