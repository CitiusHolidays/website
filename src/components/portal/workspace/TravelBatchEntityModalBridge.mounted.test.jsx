import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { TRAVEL_BATCH_MODAL } from "@/lib/portal/workspaceContract";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citius.test/portal/job-cards",
});
const messages = [];
let dialog;
let resolveSave;
let rejectSave;

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Node = dom.window.Node;
  mock.module("convex/react", () => ({
    useMutation: () => () =>
      new Promise((resolve, reject) => {
        resolveSave = resolve;
        rejectSave = reject;
      }),
  }));
  mock.module("@/components/portal/PortalToast", () => ({
    usePortalToast: () => ({
      error: (text) => messages.push(text),
      success: (text) => messages.push(text),
    }),
  }));
  mock.module("@/components/portal/EntityModal", () => ({
    EntityModal: (props) => {
      dialog = props;
      return null;
    },
  }));
});

afterAll(() => {
  mock.restore();
  dom.window.close();
});

test("Saving a Travel Batch closes the dialog as soon as the save succeeds", async () => {
  const { createRoot } = await import("react-dom/client");
  const { TravelBatchEntityModalBridge } = await import("./TravelBatchEntityModalBridge");
  let closes = 0;
  const workspace = {
    access: {},
    closeModal: () => {
      closes += 1;
    },
    form: {
      confirmedPax: 12,
      destination: "Bali",
      jobCardId: "job-1",
      travelEndDate: "2027-01-09",
      travelStartDate: "2027-01-04",
    },
    has: () => true,
    modal: TRAVEL_BATCH_MODAL,
    team: [],
  };
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<TravelBatchEntityModalBridge workspace={workspace} />));
  let pending;
  act(() => {
    pending = dialog.submit({ preventDefault: () => undefined });
  });
  expect(dialog.isSaving).toBe(true);
  expect(closes).toBe(0);
  await act(async () => {
    resolveSave("batch-1");
    const finished = await Promise.race([
      pending.then(() => "closed"),
      new Promise((resolve) => setTimeout(resolve, 100, "still waiting")),
    ]);
    expect(finished).toBe("closed");
  });
  expect(closes).toBe(1);
  expect(messages).toEqual(["Saved"]);
  await act(async () => root.unmount());
});

test("A failed save is told once: in the open form, or in a notice when it was closed", async () => {
  const { createRoot } = await import("react-dom/client");
  const { TravelBatchEntityModalBridge } = await import("./TravelBatchEntityModalBridge");
  messages.length = 0;
  const root = createRoot(document.createElement("div"));
  const draw = (modal) =>
    act(async () =>
      root.render(
        <TravelBatchEntityModalBridge
          workspace={{
            access: {},
            closeModal: () => undefined,
            form: {
              confirmedPax: 12,
              destination: "Bali",
              jobCardId: "job-1",
              travelEndDate: "2027-01-09",
              travelStartDate: "2027-01-04",
            },
            has: () => true,
            modal,
            team: [],
          }}
        />
      )
    );
  const save = async (whileItRuns) => {
    let pending;
    act(() => {
      pending = dialog.submit({ preventDefault: () => undefined });
    });
    await whileItRuns();
    await act(async () => {
      rejectSave(new Error("Not saved"));
      await pending;
    });
  };
  await draw(TRAVEL_BATCH_MODAL);
  await save(async () => undefined);
  expect(dialog.error).toBe("Not saved");
  expect(messages).toEqual([]);
  await save(() => draw(null));
  expect(messages).toEqual(["Not saved"]);
  await act(async () => root.unmount());
});
