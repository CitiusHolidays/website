import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { ConvexError } from "convex/values";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { createFakeConvex, pipelineBoardData } from "../../../../test-helpers/pipelineBoard";
import { aMoment, until } from "../portalTestWaits";

let PipelineView;
let PipelineBoardContext;
let model;
let PortalToastProvider;
const convex = createFakeConvex();
let pipelineGeometryEnabled = false;
const STAGE_LABEL_SUFFIX = / stage$/;

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/portal/pipeline",
});

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Element = dom.window.Element;
  globalThis.Node = dom.window.Node;
  globalThis.Event = dom.window.Event;
  globalThis.KeyboardEvent = dom.window.KeyboardEvent;
  globalThis.getComputedStyle = dom.window.getComputedStyle;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = (frame) => clearTimeout(frame);
  dom.window.requestAnimationFrame = globalThis.requestAnimationFrame;
  dom.window.cancelAnimationFrame = globalThis.cancelAnimationFrame;
  const originalGetBoundingClientRect = dom.window.HTMLElement.prototype.getBoundingClientRect;
  dom.window.HTMLElement.prototype.getBoundingClientRect = function getBoundingClientRect() {
    if (!pipelineGeometryEnabled) {
      return originalGetBoundingClientRect.call(this);
    }
    const stageNames = ["Inquiry", "Proposal", "Negotiation", "Confirmation", "Lost"];
    const section = this.matches?.("section[aria-label$=' stage']")
      ? this
      : this.closest?.("section[aria-label$=' stage']");
    const stage = section?.getAttribute("aria-label")?.replace(STAGE_LABEL_SUFFIX, "");
    const stageIndex = stageNames.indexOf(stage);
    const stageLeft = stageIndex < 0 ? 0 : 296 + stageIndex * 224;
    const isCard = this.matches?.("[data-pipeline-card-id]");
    const left = isCard ? stageLeft + 16 : stageLeft;
    const top = isCard ? 308 : 180;
    const width = isCard ? 176 : 200;
    const height = isCard ? 182 : 3954;
    return {
      bottom: top + height,
      height,
      left,
      right: left + width,
      toJSON: () => undefined,
      top,
      width,
      x: left,
      y: top,
    };
  };
  [{ PipelineView }, { PipelineBoardContext }, model, { PortalToastProvider }] = await Promise.all([
    import("./PipelineView"),
    import("./pipelineBoardContext"),
    import("./pipelineModel"),
    import("../PortalToast"),
  ]);
});

const noop = () => undefined;

const RAW_ERROR =
  "[CONVEX M(crm/queries:moveSalesPipelineStage)] [Request ID: 4f1c2a9be07d3315] Server Error\nUncaught Error: x\n    at handler (../convex/crm/queries.ts:12:3)\n\n  Called by client";
/** As the Convex client hands over what the server refused: its own words are in `data` only. */
const refusal = (data) => Object.assign(new ConvexError(data), { message: RAW_ERROR });
const SERVER_TEXT = /Request ID|CONVEX|Uncaught|FORBIDDEN|crm\//;
const OUT_OF_DATE = "Pipeline card is out of date. Refresh and try again.";

afterAll(() => dom.window.close());

function Board({ children, mode, rows }) {
  return (
    <convex.Provider>
      <PipelineBoardContext value={pipelineBoardData({ mode, model, rows })}>
        <PortalToastProvider>{children}</PortalToastProvider>
      </PipelineBoardContext>
    </convex.Provider>
  );
}

const SALES_ROWS = [
  {
    clientName: "Acme Group",
    id: "query-1",
    leadStage: "Inquiry",
    queryCode: "Q-0001",
    salesStatus: "Proposal in discussion",
  },
  {
    clientName: "Terminal Group",
    id: "query-2",
    leadStage: "Confirmation",
    queryCode: "Q-0002",
    salesStatus: "Order Confirmed",
  },
];

async function mount(moveSalesPipelineStage, rows = SALES_ROWS) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  /** Draws the board with the rows the server has now. */
  const showRows = (shown) =>
    act(async () =>
      root.render(
        <Board mode="sales" rows={shown}>
          <PipelineView
            canMoveSalesPipeline
            mode="sales"
            moveSalesPipelineStage={moveSalesPipelineStage}
            setMode={noop}
          />
        </Board>
      )
    );
  await showRows(rows);
  return {
    container,
    showRows,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

/** Text of the notices on screen now that contain a phrase. */
const noticesNow = (phrase) =>
  [...document.querySelectorAll("[data-sonner-toast]")]
    .map((notice) => notice.textContent)
    .filter((text) => text.includes(phrase))
    .join(" ");

/** The same, once at least one has appeared. */
async function visibleNotices(phrase) {
  await until(() => noticesNow(phrase));
  return noticesNow(phrase);
}

async function mountContracting(moveContractingPipelineStage) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <Board
        mode="contracting"
        rows={[
          {
            clientName: "Ready Group",
            contractingStatus: "Proposal in progress",
            id: "query-c1",
            proposalPreview: {
              handedOffRevision: null,
              proposalId: "proposal-c1",
              proposalRevision: 3,
            },
            queryCode: "Q-0101",
          },
          {
            clientName: "Needs Proposal Group",
            contractingStatus: "Query Received",
            id: "query-c2",
            queryCode: "Q-0102",
          },
          {
            clientName: "Confirmed Group",
            contractingStatus: "Order Confirmed",
            id: "query-c3",
            queryCode: "Q-0103",
            salesStatus: "Order Confirmed",
          },
        ]}
      >
        <PipelineView
          canMoveContractingPipeline
          mode="contracting"
          moveContractingPipelineStage={moveContractingPipelineStage}
          setMode={noop}
        />
      </Board>
    )
  );
  return {
    container,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

async function waitForStageCommit(settled, attempts = 50) {
  if (settled() || attempts === 0) {
    return settled();
  }
  await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
  return await waitForStageCommit(settled, attempts - 1);
}

/** The card's menu that moves it, after its details button has opened the card. */
async function moveMenuOf(card) {
  const toggle = card.querySelector('button[aria-label^="Details: "]');
  expect(card.querySelector('[role="combobox"]')).toBeNull();
  await act(async () => toggle.click());
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  return card.querySelector('[role="combobox"]');
}

async function chooseStage(trigger, label, settled) {
  await act(async () => {
    trigger.focus();
    trigger.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown" }));
    await Promise.resolve();
  });
  const optionShown = () => {
    const listId = trigger.getAttribute("aria-controls");
    return [...(listId ? (document.getElementById(listId)?.children ?? []) : [])].find(
      (candidate) => candidate.textContent.trim() === label
    );
  };
  await until(optionShown);
  const option = optionShown();
  expect(option).not.toBeUndefined();
  await act(async () => {
    option.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  if (!(await waitForStageCommit(settled))) {
    await act(async () => {
      option.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await waitForStageCommit(settled);
  }
}

function pointerEvent(type, clientX, pointerType = "mouse", clientY = 0) {
  const event = new Event(type, { bubbles: true });
  Object.defineProperties(event, {
    button: { value: 0 },
    clientX: { value: clientX },
    clientY: { value: clientY },
    isPrimary: { value: true },
    pointerType: { value: pointerType },
  });
  return event;
}

function touchEvent(type) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    changedTouches: { value: [{ clientX: 0, clientY: 0 }] },
    touches: { value: type === "touchend" ? [] : [{ clientX: 0, clientY: 0 }] },
  });
  return event;
}

/**
 * Waits until clicks work again. After a drag with the pointer or a finger, dnd-kit stops every click on
 * the document for a moment, and the next test's click would be lost with them.
 */
async function clicksWorkAgain() {
  const probe = document.createElement("button");
  let clicked = false;
  probe.addEventListener("click", () => {
    clicked = true;
  });
  document.body.append(probe);
  await until(() => {
    probe.click();
    return clicked;
  });
  probe.remove();
  expect(clicked).toBe(true);
}

async function cancelActiveDrag(card) {
  await act(async () => {
    card.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, code: "Escape", key: "Escape" })
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  await clicksWorkAgain();
}

describe("Mounted Sales Pipeline movement", () => {
  test("Moves one adjacent stage by keyboard, never scales, drops once, and cancels", async () => {
    const proposalRow = {
      clientName: "Keyboard Group",
      id: "query-keyboard",
      leadStage: "Proposal",
      queryCode: "Q-0099",
      salesStatus: "Proposal in discussion",
    };

    pipelineGeometryEnabled = true;
    const rightCalls = [];
    const rightView = await mount(async (args) => rightCalls.push(args), [proposalRow]);
    const rightCard = rightView.container.querySelector('[data-pipeline-card-id="query-keyboard"]');
    rightCard?.focus();
    await act(async () => {
      rightCard?.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, code: "Space", key: " " })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
      rightCard?.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, code: "ArrowRight", key: "ArrowRight" })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(rightCard?.style.transform).not.toContain("scale");
    expect(
      rightView.container.querySelector('[aria-label="Negotiation stage"]')?.className
    ).toContain("ring-2");
    await act(async () => {
      rightCard?.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, code: "Space", key: " " })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(rightCalls).toEqual([
      {
        expectedLeadStage: "Proposal",
        queryId: "query-keyboard",
        targetStage: "Negotiation",
      },
    ]);
    await rightView.unmount();

    const leftCalls = [];
    const leftView = await mount(async (args) => leftCalls.push(args), [proposalRow]);
    const leftCard = leftView.container.querySelector('[data-pipeline-card-id="query-keyboard"]');
    leftCard?.focus();
    await act(async () => {
      leftCard?.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, code: "Space", key: " " })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
      leftCard?.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, code: "ArrowLeft", key: "ArrowLeft" })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
      leftCard?.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, code: "Space", key: " " })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(leftCalls).toEqual([
      {
        expectedLeadStage: "Proposal",
        queryId: "query-keyboard",
        targetStage: "Inquiry",
      },
    ]);
    await leftView.unmount();

    const cancelCalls = [];
    const cancelView = await mount(async (args) => cancelCalls.push(args), [proposalRow]);
    const cancelCard = cancelView.container.querySelector(
      '[data-pipeline-card-id="query-keyboard"]'
    );
    cancelCard?.focus();
    await act(async () => {
      cancelCard?.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, code: "Space", key: " " })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
      cancelCard?.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, code: "ArrowRight", key: "ArrowRight" })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
      cancelCard?.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, code: "Escape", key: "Escape" })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(cancelCalls).toEqual([]);
    expect(cancelCard?.hasAttribute("data-dnd-dragging")).toBe(false);
    await cancelView.unmount();
    pipelineGeometryEnabled = false;
  });

  test("Activates pointer, touch, and keyboard sensors on non-interactive card content", async () => {
    const calls = [];

    const pointerView = await mount(async (args) => calls.push(args));
    const pointerCard = pointerView.container.querySelector('[data-pipeline-card-id="query-1"]');
    const pointerTarget = pointerCard?.querySelector("div");
    await act(async () => {
      pointerTarget?.dispatchEvent(pointerEvent("pointerdown", 0));
      document.dispatchEvent(pointerEvent("pointermove", 12));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(pointerCard?.getAttribute("data-dnd-dragging")).toBe("true");
    await cancelActiveDrag(pointerCard);
    await pointerView.unmount();

    const touchView = await mount(async (args) => calls.push(args));
    const touchCard = touchView.container.querySelector('[data-pipeline-card-id="query-1"]');
    const touchTarget = touchCard?.querySelector("div");
    await act(async () => {
      touchTarget?.dispatchEvent(touchEvent("touchstart"));
      await Promise.resolve();
    });
    await until(() => touchCard?.getAttribute("data-dnd-dragging") === "true");
    expect(touchCard?.getAttribute("data-dnd-dragging")).toBe("true");
    await cancelActiveDrag(touchCard);
    await touchView.unmount();

    const keyboardView = await mount(async (args) => calls.push(args));
    const keyboardCard = keyboardView.container.querySelector('[data-pipeline-card-id="query-1"]');
    keyboardCard?.focus();
    await act(async () => {
      keyboardCard?.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, code: "Space", key: " " })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(keyboardCard?.getAttribute("data-dnd-dragging")).toBe("true");
    await cancelActiveDrag(keyboardCard);
    await keyboardView.unmount();

    expect(calls).toEqual([]);
  });

  test("Keeps nested copy and Select controls outside the drag activator", async () => {
    const calls = [];
    const view = await mount(async (args) => calls.push(args));
    const card = view.container.querySelector('[data-pipeline-card-id="query-1"]');
    const select = await moveMenuOf(card);
    const pointerDown = new Event("pointerdown", { bubbles: true });
    Object.defineProperties(pointerDown, {
      button: { value: 0 },
      isPrimary: { value: true },
      pointerType: { value: "mouse" },
    });

    await act(async () => {
      select?.dispatchEvent(pointerDown);
      select?.dispatchEvent(new Event("touchstart", { bubbles: true }));
      select?.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, code: "Space", key: " " })
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(card?.hasAttribute("data-dnd-dragging")).toBe(false);
    expect(calls).toEqual([]);
    expect(select?.getAttribute("aria-expanded")).toBe("false");
    await view.unmount();
  });

  test("Offers pointer and keyboard movement only for safe routine stages", async () => {
    const calls = [];
    const view = await mount(async (args) => calls.push(args));
    const movable = view.container.querySelector('[data-pipeline-card-id="query-1"]');
    const terminal = view.container.querySelector('[data-pipeline-card-id="query-2"]');
    const select = await moveMenuOf(movable);

    expect(movable?.hasAttribute("draggable")).toBe(false);
    expect(movable?.getAttribute("role")).toBe("group");
    expect(movable?.getAttribute("aria-roledescription")).toBe("draggable pipeline card");
    expect(movable?.getAttribute("tabindex")).toBe("0");
    expect(terminal?.hasAttribute("draggable")).toBe(false);
    expect(terminal?.getAttribute("role")).toBeNull();
    expect(await moveMenuOf(terminal)).toBeNull();
    expect(select.textContent).toContain("Move to");

    await act(async () => {
      terminal?.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, code: "Space", key: " " })
      );
      terminal?.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, code: "ArrowLeft", key: "ArrowLeft" })
      );
      terminal?.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, code: "Space", key: " " })
      );
      await Promise.resolve();
    });
    expect(calls).toEqual([]);

    await chooseStage(select, "Proposal", () => calls.length === 1);

    expect(calls).toEqual([
      { expectedLeadStage: "Inquiry", queryId: "query-1", targetStage: "Proposal" },
    ]);
    expect(view.container.querySelector('[role="status"]')?.textContent).toContain(
      "Moved Acme Group to Proposal"
    );
    expect(view.container.querySelector('[aria-label="Proposal stage"]')?.textContent).toContain(
      "Acme Group"
    );
    await view.unmount();
  });

  describe("A card whose move is being saved", () => {
    const cardIn = (view, stage) =>
      view.container.querySelector(
        `[aria-label="${stage} stage"] [data-pipeline-card-id="query-1"]`
      );
    const isMarked = (card) => card.className.split(" ").includes("bg-portal-accent-soft");
    const startMove = async () => {
      const save = Promise.withResolvers();
      const view = await mount(() => save.promise);
      expect(isMarked(cardIn(view, "Inquiry"))).toBe(false);
      await chooseStage(await moveMenuOf(cardIn(view, "Inquiry")), "Proposal", () =>
        Boolean(cardIn(view, "Proposal"))
      );
      expect(isMarked(cardIn(view, "Proposal"))).toBe(true);
      expect(
        view.container.querySelectorAll('article[class~="bg-portal-accent-soft"]')
      ).toHaveLength(1);
      return { save, view };
    };

    test("Is filled in its new column until the save lands", async () => {
      const { save, view } = await startMove();
      const card = cardIn(view, "Proposal");
      await act(async () => save.resolve());
      await view.showRows([{ ...SALES_ROWS[0], leadStage: "Proposal" }, SALES_ROWS[1]]);
      expect(cardIn(view, "Proposal")).toBe(card);
      expect(isMarked(card)).toBe(false);
      await view.unmount();
    });

    test("Is white again in its old column when the move is refused, and the notice names it", async () => {
      const { save, view } = await startMove();
      await act(async () => save.reject(refusal(OUT_OF_DATE)));
      await until(() => cardIn(view, "Inquiry"));
      expect(cardIn(view, "Proposal")).toBeNull();
      expect(isMarked(cardIn(view, "Inquiry"))).toBe(false);
      expect(await visibleNotices("Acme Group")).toContain("Could not move Acme Group to Proposal");
      await view.unmount();
    });
  });

  for (const [what, error, sentence] of [
    ["The server's own sentence as it is", refusal(OUT_OF_DATE), OUT_OF_DATE],
    [
      "What to do when the server only sends a code",
      refusal("FORBIDDEN"),
      "You do not have access to this move. Ask an Admin to check your role.",
    ],
    ["What to do when the server breaks", new Error(RAW_ERROR), "Refresh the page and try again."],
    [
      "What to do when the refusal has no words",
      refusal({ code: 7 }),
      "Refresh the page and try again.",
    ],
    ["What to do when it is no error at all", "x", "Refresh the page and try again."],
  ]) {
    test(`A refused move says: ${what}`, async () => {
      const view = await mount(() => Promise.reject(error));
      const status = () => view.container.querySelector('[role="status"]').textContent.trim();
      await chooseStage(
        await moveMenuOf(view.container.querySelector('[data-pipeline-card-id="query-1"]')),
        "Proposal",
        () => status().includes("Could not move")
      );
      const words = `Could not move Acme Group to Proposal. ${sentence}`;
      expect(status()).toBe(words);
      await until(() => noticesNow(words));
      expect(noticesNow("Could not move")).toContain(words);
      expect(document.body.textContent).not.toMatch(SERVER_TEXT);
      await view.unmount();
    });
  }

  test("Announces a stale failure and restores the original column", async () => {
    const view = await mount(() => Promise.reject(refusal(OUT_OF_DATE)));
    const select = await moveMenuOf(
      view.container.querySelector('[data-pipeline-card-id="query-1"]')
    );

    await chooseStage(select, "Proposal", () =>
      Boolean(
        view.container
          .querySelector('[role="status"]')
          ?.textContent.includes("Could not move Acme Group to Proposal")
      )
    );

    expect(view.container.querySelector('[role="status"]')?.textContent).toContain(
      "Could not move Acme Group to Proposal"
    );
    expect(view.container.querySelector('[aria-label="Inquiry stage"]')?.textContent).toContain(
      "Acme Group"
    );
    expect(await visibleNotices("Acme Group")).toContain(
      view.container.querySelector('[role="status"]').textContent.trim()
    );
    await view.unmount();
  });

  test("Shows why a dropped card was refused, and says nothing when it is put back", async () => {
    const calls = [];
    const row = {
      clientName: "Dropped Group",
      id: "query-drop",
      leadStage: "Negotiation",
      queryCode: "Q-0100",
      salesStatus: "Proposal in discussion",
    };
    pipelineGeometryEnabled = true;
    const view = await mount(async (args) => calls.push(args), [row]);
    const card = view.container.querySelector('[data-pipeline-card-id="query-drop"]');
    const drag = async (toX) => {
      for (const [target, type, x] of [
        [card.querySelector("div"), "pointerdown", 800],
        [document, "pointermove", 820],
        [document, "pointermove", toX],
        [document, "pointerup", toX],
      ]) {
        // biome-ignore lint/performance/noAwaitInLoops: a drag is an ordered gesture.
        await act(async () => {
          target.dispatchEvent(pointerEvent(type, x, "mouse", 400));
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
      }
      await clicksWorkAgain();
    };
    await drag(830);
    await aMoment();
    expect(noticesNow("Cannot")).toBe("");

    await drag(1000);
    pipelineGeometryEnabled = false;
    const announced = view.container.querySelector('[role="status"]').textContent.trim();
    expect(announced).toContain("Cannot drop on Confirmation");
    expect(await visibleNotices("Cannot drop on Confirmation")).toContain(announced);
    expect(calls).toEqual([]);
    await view.unmount();
  });
});

describe("Mounted Contracting Pipeline movement", () => {
  test("Offers pointer and keyboard handoff only after proposal creation", async () => {
    const calls = [];
    const view = await mountContracting(async (args) => calls.push(args));
    const ready = view.container.querySelector('[data-pipeline-card-id="query-c1"]');
    const needsProposal = view.container.querySelector('[data-pipeline-card-id="query-c2"]');
    const terminal = view.container.querySelector('[data-pipeline-card-id="query-c3"]');
    const select = await moveMenuOf(ready);

    expect(ready?.hasAttribute("draggable")).toBe(false);
    expect(ready?.getAttribute("role")).toBe("group");
    expect(ready?.getAttribute("aria-roledescription")).toBe("draggable pipeline card");
    expect(ready?.getAttribute("tabindex")).toBe("0");
    expect(needsProposal?.hasAttribute("draggable")).toBe(false);
    expect(needsProposal?.getAttribute("role")).toBeNull();
    expect(await moveMenuOf(needsProposal)).toBeNull();
    expect(terminal?.hasAttribute("draggable")).toBe(false);
    expect(terminal?.getAttribute("role")).toBeNull();
    expect(await moveMenuOf(terminal)).toBeNull();
    expect(select.textContent).toContain("Move to");

    await chooseStage(select, "Proposal sent", () => calls.length === 1);

    expect(calls).toEqual([
      {
        expectedContractingStatus: "Proposal in progress",
        proposalId: "proposal-c1",
        proposalRevision: 3,
        queryId: "query-c1",
        targetStage: "Proposal sent",
      },
    ]);
    expect(view.container.querySelector('[role="status"]')?.textContent).toContain(
      "Moved Ready Group to Proposal sent"
    );
    expect(
      view.container.querySelector('[aria-label="Proposal sent stage"]')?.textContent
    ).toContain("Ready Group");
    await view.unmount();
  });

  test("Announces stale handoff failure and rolls back the Contracting column", async () => {
    const view = await mountContracting(() => Promise.reject(refusal(OUT_OF_DATE)));
    const select = await moveMenuOf(
      view.container.querySelector('[data-pipeline-card-id="query-c1"]')
    );

    await chooseStage(select, "Proposal sent", () =>
      Boolean(
        view.container
          .querySelector('[role="status"]')
          ?.textContent.includes("Could not move Ready Group to Proposal sent")
      )
    );

    expect(view.container.querySelector('[role="status"]')?.textContent).toContain(
      "Could not move Ready Group to Proposal sent"
    );
    expect(
      view.container.querySelector('[aria-label="Proposal in progress stage"]')?.textContent
    ).toContain("Ready Group");
    await view.unmount();
  });
});
