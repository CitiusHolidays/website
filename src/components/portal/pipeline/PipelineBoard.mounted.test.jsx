import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { aMoment, until } from "@/components/portal/portalTestWaits";
import {
  createFakeConvex,
  pipelineBoardData,
  pipelineFeed,
} from "../../../../test-helpers/pipelineBoard";
import { installRenderCounter } from "../../../../test-helpers/renderCounter";

const renders = installRenderCounter();
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citius.test/portal/pipeline",
});
const noop = () => undefined;
const STAGE_NAMES = ["Inquiry", "Proposal", "Negotiation", "Confirmation", "Lost"];
let geometry = false;
let phone = false;
let modules;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  for (const key of [
    "document",
    "Element",
    "Event",
    "HTMLElement",
    "KeyboardEvent",
    "Node",
    "getComputedStyle",
  ]) {
    globalThis[key] = dom.window[key];
  }
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = (frame) => clearTimeout(frame);
  dom.window.requestAnimationFrame = globalThis.requestAnimationFrame;
  dom.window.cancelAnimationFrame = globalThis.cancelAnimationFrame;
  dom.window.matchMedia = (query) => ({
    addEventListener: noop,
    matches: phone && query.includes("max-width: 767.98px"),
    removeEventListener: noop,
  });
  const measured = dom.window.HTMLElement.prototype.getBoundingClientRect;
  dom.window.HTMLElement.prototype.getBoundingClientRect = function getBoundingClientRect() {
    if (!geometry) {
      return measured.call(this);
    }
    const stage = this.closest?.("section[aria-label$=' stage']")?.getAttribute("aria-label");
    const index = STAGE_NAMES.indexOf(stage?.replace(" stage", ""));
    const left = index < 0 ? 0 : 300 + index * 220;
    return {
      bottom: 700,
      height: 600,
      left,
      right: left + 200,
      top: 100,
      width: 200,
      x: left,
      y: 100,
    };
  };
  const [{ createRoot }, { PipelineView }, model, board, totals, drawer, toast] = await Promise.all(
    [
      import("react-dom/client"),
      import("./PipelineView"),
      import("./pipelineModel"),
      import("./pipelineBoardContext"),
      import("./pipelineTotalsContext"),
      import("../record/recordDrawerContext"),
      import("../PortalToast"),
    ]
  );
  modules = { createRoot, model, PipelineView, ...board, ...totals, ...drawer, ...toast };
});

afterEach(() => {
  geometry = false;
  phone = false;
  dom.window.localStorage.clear();
});
afterAll(() => dom.window.close());

const row = (id, clientName, leadStage, more = {}) => ({
  clientName,
  id,
  leadStage,
  queryCode: `Q-${id}`,
  salesStatus: "Proposal in discussion",
  ...more,
});
const ROWS = [
  row("n1", "Nilgiri Agrotech", "Negotiation"),
  row("i1", "Acme Group", "Inquiry", {
    destination: "Singapore",
    paxCount: 60,
    salesOwnerName: "Ananya Bhattacharjee",
    salesStageChangedAt: new Date(Date.now() - 12 * 86_400_000).toISOString(),
    travelEndDate: "2027-03-18",
    travelStartDate: "2027-03-12",
  }),
  row("p1", "Dakshin Cement", "Proposal"),
  row("i2", "Lumina Lighting", "Inquiry"),
  row("c1", "Murugan Oberoi", "Confirmation", { salesStatus: "Order Confirmed" }),
];
const total = (count) => ({ count, status: "available" });
const TOTALS = {
  scope: "all",
  stages: [
    { stage: "Inquiry", total: total(88) },
    { stage: "Proposal", total: total(1) },
    { stage: "Negotiation", total: total(52) },
    { stage: "Confirmation", total: total(104) },
    { stage: "Lost", total: total(94) },
  ],
};

async function mount({ current = null, totals = TOTALS, ...props } = {}) {
  const {
    createRoot,
    model,
    PipelineBoardContext,
    PipelineTotalsContext,
    PipelineView,
    PortalToastProvider,
  } = modules;
  const { RecordDrawerContext } = modules;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const opened = [];
  const convex = createFakeConvex();
  const drawer = (link) => ({
    current: link,
    openRecord: (record, options) => opened.push({ ...options, id: record.id, kind: record.kind }),
  });
  const render = async (next = {}) => {
    const { board, more, rows = ROWS, ...view } = { ...props, ...next };
    await act(async () =>
      root.render(
        <convex.Provider>
          <PortalToastProvider>
            <RecordDrawerContext value={drawer(next.current ?? current)}>
              <PipelineTotalsContext value={totals ?? undefined}>
                <PipelineBoardContext value={board ?? pipelineBoardData({ model, more, rows })}>
                  <PipelineView
                    canMoveSalesPipeline
                    mode="sales"
                    moveSalesPipelineStage={async () => ({})}
                    setMode={noop}
                    {...view}
                  />
                </PipelineBoardContext>
              </PipelineTotalsContext>
            </RecordDrawerContext>
          </PortalToastProvider>
        </convex.Provider>
      )
    );
  };
  await render();
  const button = (name) =>
    [...container.querySelectorAll("button")].find(
      (candidate) => (candidate.getAttribute("aria-label") ?? candidate.textContent.trim()) === name
    );
  const card = (id) => container.querySelector(`[data-pipeline-card-id="${id}"]`);
  const details = (id) => card(id).querySelector('button[aria-label^="Details: "]');
  /** Opens the card in place, when it is not open yet. */
  const showDetails = async (id) => {
    if (details(id).getAttribute("aria-expanded") === "false") {
      await act(async () => {
        details(id).focus();
        details(id).click();
        await tick();
      });
    }
  };
  return {
    button,
    card,
    click: async (name) => {
      const target = button(name);
      await act(async () => {
        target.focus();
        target.click();
        await tick();
      });
    },
    container,
    convex,
    details,
    move: async (id, stage) => {
      await showDetails(id);
      const select = container.querySelector(`[data-pipeline-card-id="${id}"] [role="combobox"]`);
      act(() => select.focus());
      await act(async () =>
        select.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown" }))
      );
      await until(() => stageOption(select, stage));
      await act(async () => stageOption(select, stage).click());
      await until(() => !select.isConnected || select.getAttribute("aria-expanded") === "false");
    },
    opened,
    render,
    showDetails,
    stage: (name) => container.querySelector(`section[aria-label="${name} stage"]`),
    status: () => container.querySelector('[role="status"]').textContent,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

/** The stage in the open list of a card's stage control. */
const stageOption = (select, stage) =>
  [...(document.getElementById(select.getAttribute("aria-controls"))?.children ?? [])].find(
    (candidate) => candidate.textContent.trim() === stage
  );

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

function pointer(type, clientX) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    button: { value: 0 },
    clientX: { value: clientX },
    clientY: { value: 400 },
    isPrimary: { value: true },
    pointerType: { value: "mouse" },
  });
  return event;
}

async function send(steps) {
  for (const [target, event] of steps) {
    // biome-ignore lint/performance/noAwaitInLoops: a gesture is an ordered sequence.
    await act(async () => {
      target.dispatchEvent(event);
      await tick();
    });
  }
}

const key = (code) => new KeyboardEvent("keydown", { bubbles: true, code, key: code });

describe("Pipeline cards", () => {
  test("Closed, a card says the facts one looks for first, each with its whole text", async () => {
    const board = await mount({
      rows: [
        { ...ROWS[1], destination: "Kochi, Munnar & Kumarakom, Kerala" },
        row("i2", "Lumina Lighting", "Inquiry"),
      ],
    });
    const card = board.card("i1");
    const seen = card.cloneNode(true);
    for (const hidden of seen.querySelectorAll(".sr-only")) {
      hidden.remove();
    }
    expect(seen.textContent).toBe("Acme GroupKochi +212 – 18 Mar·60 paxAB12 days");
    const spoken = card.cloneNode(true);
    for (const silent of spoken.querySelectorAll("[aria-hidden]")) {
      silent.remove();
    }
    for (const fact of [
      "Kochi, Munnar & Kumarakom, Kerala",
      "12/03/2027 – 18/03/2027",
      "Owner: Ananya Bhattacharjee",
      "12 days in this stage",
    ]) {
      expect(spoken.textContent.split(fact)).toHaveLength(2);
    }
    expect(spoken.textContent).not.toContain("Kochi +2");
    const hovered = board.button("Open Acme Group").closest("[title]");
    expect(hovered.title).toBe(
      "Acme Group\nKochi, Munnar & Kumarakom, Kerala\n12/03/2027 – 18/03/2027\nOwner: Ananya Bhattacharjee"
    );
    expect(card.querySelector('[role="combobox"]')).toBeNull();
    expect(
      card.querySelector('[aria-label="Needs attention: Contracting handoff pending"]')
    ).not.toBeNull();
    // An open Query that nobody owns is said, and a missing place or date waits in the open card.
    expect(board.card("i2").textContent).toContain("Unassigned");
    expect(board.card("i2").textContent).not.toContain("TBD");
    await board.showDetails("i2");
    expect(board.card("i2").textContent.split("TBD")).toHaveLength(3);
    await board.unmount();
  });

  test("Open, it leads with the client, then the code, then labelled facts and time in stage", async () => {
    const board = await mount();
    await board.showDetails("i1");
    const card = board.card("i1");
    const text = card.textContent;
    expect(text.indexOf("Acme Group")).toBeLessThan(text.indexOf("Q-i1"));
    const facts = Object.fromEntries(
      [...card.querySelectorAll("dl > div")].map((fact) => [
        fact.querySelector("dt").textContent,
        fact.querySelector("dd").textContent,
      ])
    );
    expect(facts).toEqual({
      Destination: "Singapore",
      Owner: "Ananya Bhattacharjee",
      Pax: "60 pax",
      "Travel dates": "12/03 – 18/03/2027",
    });
    expect(text).toContain("12 days");
    expect(
      card.querySelector('[aria-label="Needs attention: Contracting handoff pending"]')
    ).not.toBeNull();
    await board.showDetails("i2");
    expect(board.card("i2").textContent).toContain("Unassigned");
    await board.unmount();
  });

  test("The details button opens the card in place and keeps focus, and Move to comes next", async () => {
    const board = await mount();
    const toggle = board.details("i1");
    await board.showDetails("i1");
    expect(board.opened).toEqual([]);
    expect(board.details("i1")).toBe(toggle);
    expect(document.activeElement).toBe(toggle);
    const controls = [...board.card("i1").querySelectorAll("button")];
    expect(controls[controls.indexOf(toggle) + 1].getAttribute("role")).toBe("combobox");
    expect(board.details("i2").getAttribute("aria-expanded")).toBe("false");
    await send([
      [toggle, key("Space")],
      [toggle, pointer("pointerdown", 400)],
      [document, pointer("pointermove", 430)],
    ]);
    expect(board.card("i1").hasAttribute("data-dnd-dragging")).toBe(false);
    await act(async () => toggle.click());
    expect(board.card("i1").querySelector('[role="combobox"]')).toBeNull();
    await board.unmount();
  });

  test("Show details sets every card, forgets those opened by hand, and is remembered", async () => {
    const expanded = (view) =>
      ["i1", "i2", "p1"].map((id) => view.details(id).getAttribute("aria-expanded") === "true");
    const pressed = (view) => view.button("Show details").getAttribute("aria-pressed");
    const flip = (view) => view.click("Show details");
    const board = await mount();
    await board.showDetails("i1");
    expect(expanded(board)).toEqual([true, false, false]);
    expect(pressed(board)).toBe("false");
    await flip(board);
    expect(expanded(board)).toEqual([true, true, true]);
    expect(pressed(board)).toBe("true");
    expect(document.activeElement).toBe(board.button("Show details"));
    await act(async () => board.details("p1").click());
    expect(expanded(board)).toEqual([true, true, false]);
    await board.unmount();

    const again = await mount();
    expect(expanded(again)).toEqual([true, true, true]);
    expect(pressed(again)).toBe("true");
    await again.showDetails("i1");
    await flip(again);
    expect(expanded(again)).toEqual([false, false, false]);
    await again.click("Fold board");
    expect(again.button("Show details")).toBeUndefined();
    await again.unmount();
  });

  test("A browser that refuses storage still opens every card for the visit", async () => {
    const refuse = () => {
      throw new Error("Storage is blocked.");
    };
    const real = Object.getOwnPropertyDescriptor(dom.window, "localStorage");
    Object.defineProperty(dom.window, "localStorage", { configurable: true, get: refuse });
    const board = await mount();
    const flip = () => board.click("Show details");
    await flip();
    expect(board.details("i2").getAttribute("aria-expanded")).toBe("true");
    await flip();
    expect(board.details("i2").getAttribute("aria-expanded")).toBe("false");
    await board.unmount();
    Object.defineProperty(dom.window, "localStorage", real);
  });

  test("A card moved from its menu stays open in the new column, with focus on it", async () => {
    const board = await mount();
    await board.move("i2", "Proposal");
    expect(board.stage("Proposal").contains(board.card("i2"))).toBe(true);
    expect(board.details("i2").getAttribute("aria-expanded")).toBe("true");
    await until(() => document.activeElement === board.button("Open Lumina Lighting"));
    await board.unmount();
  });

  test("One target opens the record, in board order, and marks the open card", async () => {
    const board = await mount();
    expect(board.card("i1").querySelectorAll("[data-record-opener]")).toHaveLength(1);
    await board.click("Open Lumina Lighting");
    expect(board.opened).toEqual([
      { id: "i2", kind: "query", order: ["i1", "i2", "p1", "n1", "c1"] },
    ]);
    await board.render({ current: { id: "i2", kind: "query" } });
    expect(board.button("Open Lumina Lighting").getAttribute("aria-current")).toBe("true");
    expect(board.button("Open Acme Group").getAttribute("aria-current")).toBeNull();
    await board.unmount();
  });

  test("People who may not move cards still open them, and nothing drags", async () => {
    const board = await mount({ canMoveSalesPipeline: false });
    await board.showDetails("i1");
    expect(board.container.querySelector('[role="combobox"]')).toBeNull();
    expect(board.container.querySelector("[aria-roledescription]")).toBeNull();
    await board.click("Open Acme Group");
    expect(board.opened).toHaveLength(1);
    await board.unmount();
  });

  test("A press that does not travel opens; a drag never does, even dropped where it began", async () => {
    geometry = true;
    const board = await mount();
    const opener = board.button("Open Acme Group");
    await send([
      [opener, pointer("pointerdown", 400)],
      [document, pointer("pointermove", 404)],
      [document, pointer("pointerup", 404)],
    ]);
    expect(board.card("i1").hasAttribute("data-dnd-dragging")).toBe(false);
    await act(async () => opener.click());
    expect(board.opened).toHaveLength(1);

    await send([
      [opener, pointer("pointerdown", 400)],
      [document, pointer("pointermove", 420)],
    ]);
    expect(board.card("i1").getAttribute("data-dnd-dragging")).toBe("true");
    await send([[opener, key("Escape")]]);
    await act(async () => tick(80));
    await act(async () => opener.click());
    expect(board.opened).toHaveLength(1);

    await send([[opener, pointer("pointerdown", 400)]]);
    await act(async () => opener.click());
    expect(board.opened).toHaveLength(2);
    await board.unmount();
  });

  test("Enter and Space on the open button never pick the card up", async () => {
    const board = await mount();
    const opener = board.button("Open Acme Group");
    await send([
      [opener, key("Space")],
      [opener, key("Enter")],
    ]);
    expect(board.card("i1").hasAttribute("data-dnd-dragging")).toBe(false);
    await board.unmount();
  });
});

describe("Pipeline columns", () => {
  test("Headings carry the stage's true count and say how much of it is loaded", async () => {
    const loadMore = [];
    const board = await mount({
      more: { canLoadMore: true, loadMore: () => loadMore.push("asked") },
    });
    const heading = (stage) => board.stage(stage).querySelector("h3").textContent;
    expect(heading("Inquiry")).toBe("Inquiry88, 88 queries");
    expect(board.stage("Inquiry").textContent).toContain("2 of 88 loaded");
    expect(board.stage("Proposal").textContent).not.toContain("loaded");
    expect(board.button("Load more: Proposal")).toBeUndefined();
    expect(board.stage("Lost").textContent).toContain("None of 94 loaded yet");
    await board.click("Load more: Inquiry");
    expect(loadMore).toEqual(["asked"]);
    await board.unmount();
  });

  test("Without a server count a heading never passes loaded cards off as the total", async () => {
    const board = await mount({ more: { canLoadMore: true }, totalsHidden: true });
    expect(board.stage("Inquiry").querySelector("h3").textContent).toBe(
      "Inquiry2+, 2 loaded so far"
    );
    await board.render({ more: {} });
    expect(board.stage("Inquiry").querySelector("h3").textContent).toBe("Inquiry2");
    await board.unmount();
  });

  test("A column folds to a strip, keeps focus, says so, and stays folded next time", async () => {
    const board = await mount();
    await board.click("Fold Inquiry");
    expect(board.card("i1")).toBeNull();
    expect(board.stage("Inquiry").textContent).toContain("88");
    const strip = board.button("Unfold Inquiry, 88 queries");
    expect(strip.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(strip);
    expect(board.status()).toContain("Inquiry folded");
    await board.click("Open Dakshin Cement");
    expect(board.opened[0].order).toEqual(["p1", "n1", "c1"]);
    await board.unmount();

    const again = await mount();
    expect(again.card("i1")).toBeNull();
    await again.click("Unfold Inquiry, 88 queries");
    expect(again.card("i1")).not.toBeNull();
    expect(document.activeElement).toBe(again.button("Fold Inquiry"));
    expect(again.status()).toContain("Inquiry unfolded");
    await again.unmount();
  });

  test("A folded column still takes a dropped card", async () => {
    geometry = true;
    const moves = [];
    const board = await mount({
      moveSalesPipelineStage: (args) => {
        moves.push(args);
        return Promise.resolve({});
      },
    });
    await board.click("Fold Proposal");
    await send([
      [board.button("Open Acme Group"), pointer("pointerdown", 400)],
      [document, pointer("pointermove", 420)],
      [document, pointer("pointermove", 600)],
    ]);
    expect(board.stage("Proposal").className).toContain("ring-2");
    await send([[document, pointer("pointerup", 600)]]);
    expect(moves).toEqual([
      { expectedLeadStage: "Inquiry", queryId: "i1", targetStage: "Proposal" },
    ]);
    // dnd-kit swallows clicks for 50ms after a drop.
    await act(async () => tick(80));
    await board.unmount();
  });

  test("A card moved here and then by someone else follows the server", async () => {
    const board = await mount();
    const at = (leadStage) =>
      board.render({
        rows: ROWS.map((item) => (item.id === "i2" ? { ...item, leadStage } : item)),
      });
    await board.move("i2", "Proposal");
    expect(board.stage("Proposal").textContent).toContain("Lumina Lighting");
    await at("Proposal");
    await at("Negotiation");
    expect(board.stage("Negotiation").textContent).toContain("Lumina Lighting");
    expect(board.card("i2").textContent).not.toContain("Moving");
    await board.unmount();
  });

  test("The whole board folds to a link to the list and is remembered", async () => {
    const board = await mount({ listHref: "/portal/queries?q=cement" });
    await board.click("Fold board");
    expect(board.stage("Inquiry")).toBeNull();
    const link = board.container.querySelector('a[href="/portal/queries?q=cement"]');
    expect(link.textContent).toContain("list");
    expect(board.button("Show board").getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(board.button("Show board"));
    await board.unmount();
    const again = await mount();
    await again.click("Show board");
    expect(again.stage("Inquiry")).not.toBeNull();
    await again.unmount();
  });

  test("A picked stage is the open column; the others are strips that pick theirs", async () => {
    const picks = [];
    const board = await mount({
      onPickStage: (stage) => picks.push(stage),
      pickedStage: "Proposal",
      rows: [ROWS[2]],
    });
    expect(board.card("p1")).not.toBeNull();
    expect(board.button("Fold Proposal")).toBeUndefined();
    await board.click("Show Inquiry, 88 queries");
    expect(picks).toEqual(["Inquiry"]);
    await board.unmount();
  });
});

describe("A move while two columns catch up", () => {
  const STAMP = { after: "2026-12-20T10:00:00.000Z", before: "2026-12-01T10:00:00.000Z" };
  const LATER = "2026-12-21T10:00:00.000Z";
  const inquiry = row("i2", "Lumina Lighting", "Inquiry", { salesStageChangedAt: STAMP.before });
  const proposal = { ...inquiry, leadStage: "Proposal", salesStageChangedAt: STAMP.after };
  const other = row("p1", "Dakshin Cement", "Proposal");
  /** What each column has been sent so far. */
  const sent = (columns, scope = "test") => ({
    feeds: Object.fromEntries(
      STAGE_NAMES.map((stage) => [
        stage,
        pipelineFeed(columns[stage], { canLoadMore: stage === "Proposal" }),
      ])
    ),
    rows: [
      ...new Map(
        Object.values(columns)
          .flat()
          .map((item) => [item.id, item])
      ).values(),
    ],
    scope,
  });
  const before = sent({ Inquiry: [inquiry], Proposal: [other] });
  const after = sent({ Proposal: [proposal, other] });
  const detail = 'crm/queries:getDetail {"queryId":"i2"}';
  const places = (board, id = "i2") =>
    [...board.container.querySelectorAll(`[data-pipeline-card-id="${id}"]`)].map((card) =>
      card.closest("section").getAttribute("aria-label")
    );

  for (const [first, between] of [
    ["target", sent({ Inquiry: [inquiry], Proposal: [proposal, other] })],
    ["source", sent({ Proposal: [other] })],
  ]) {
    test(`Shows the card once when the ${first} column is sent first, before or after the answer`, async () => {
      for (const answersFirst of [true, false]) {
        let answer = noop;
        // biome-ignore lint/performance/noAwaitInLoops: each run is an ordered sequence.
        const board = await mount({
          board: before,
          moveSalesPipelineStage: () =>
            new Promise((resolve) => {
              answer = () => act(async () => resolve({}));
            }),
        });
        await board.move("i2", "Proposal");
        expect(places(board)).toEqual(["Proposal stage"]);
        expect(board.card("i2").textContent).toContain("Moving");
        if (answersFirst) {
          await answer();
          expect(places(board)).toEqual(["Proposal stage"]);
        }
        await board.render({ board: between });
        expect(places(board)).toEqual(["Proposal stage"]);
        await board.render({ board: after });
        expect(places(board)).toEqual(["Proposal stage"]);
        expect(board.card("i2").textContent).not.toContain("Moving");
        await answer();
        expect(places(board)).toEqual(["Proposal stage"]);
        expect(board.convex.watched()).toEqual([]);
        await board.unmount();
      }
    });
  }

  test("A refused card goes back, also when its old column was sent again meanwhile", async () => {
    let refuse = noop;
    const board = await mount({
      board: before,
      moveSalesPipelineStage: () =>
        new Promise((_, reject) => {
          refuse = () => act(async () => reject(new Error("Changed by someone else.")));
        }),
    });
    await board.move("i2", "Proposal");
    await board.render({ board: { ...before, feeds: { ...before.feeds } } });
    expect(places(board)).toEqual(["Proposal stage"]);
    await refuse();
    expect(places(board)).toEqual(["Inquiry stage"]);
    expect(board.card("i2").textContent).not.toContain("Moving");
    expect(board.status()).toContain("Could not move Lumina Lighting to Proposal");
    await board.unmount();
  });

  test("A card refused because someone else moved it shows where they put it", async () => {
    const taken = { ...inquiry, leadStage: "Negotiation", salesStageChangedAt: LATER };
    let refuse = noop;
    const board = await mount({
      board: before,
      moveSalesPipelineStage: () =>
        new Promise((_, reject) => {
          refuse = () => act(async () => reject(new Error("Changed by someone else.")));
        }),
    });
    await board.move("i2", "Proposal");
    await board.render({ board: sent({ Negotiation: [taken], Proposal: [other] }) });
    expect(places(board)).toEqual(["Negotiation stage"]);
    await refuse();
    expect(places(board)).toEqual(["Negotiation stage"]);
    await board.unmount();
  });

  test("A colleague's move never shows twice, whichever column is sent first", async () => {
    const board = await mount({ board: before });
    await board.render({ board: sent({ Inquiry: [inquiry], Proposal: [proposal, other] }) });
    expect(places(board)).toEqual(["Proposal stage"]);
    await board.render({ board: after });
    expect(places(board)).toEqual(["Proposal stage"]);
    await board.render({ board: sent({ Inquiry: [], Proposal: [other] }) });
    await board.render({ board: before });
    expect(places(board)).toEqual(["Inquiry stage"]);
    await board.unmount();
  });

  test("A card moved past its new column's loaded pages stays, and follows the server", async () => {
    const { api } = await import("@convex/_generated/api");
    const board = await mount({ board: before });
    await board.move("i2", "Proposal");
    await board.render({ board: sent({ Proposal: [other] }) });
    expect(places(board)).toEqual(["Proposal stage"]);
    expect(board.card("i2").textContent).not.toContain("Moving");
    expect(board.convex.watched()).toEqual([detail]);
    const says = (value) =>
      board.convex.answer(api.crm.queries.getDetail, { queryId: "i2" }, value);
    await says({ ...proposal, clientName: "Lumina Lights" });
    expect(board.card("i2").textContent).toContain("Lumina Lights");

    await board.move("i2", "Negotiation");
    expect(places(board)).toEqual(["Negotiation stage"]);
    await says({ ...inquiry, leadStage: "Negotiation" });
    expect(places(board)).toEqual(["Negotiation stage"]);
    await says({ ...inquiry, leadStage: "Lost", salesStatus: "Order Lost" });
    expect(places(board)).toEqual(["Lost stage"]);
    await says(null);
    expect(places(board)).toEqual([]);
    await board.unmount();
  });

  test("Loading the page that holds a kept card stops reading it by itself", async () => {
    const board = await mount({ board: before });
    await board.move("i2", "Proposal");
    await board.render({ board: sent({ Proposal: [other] }) });
    expect(board.convex.watched()).toEqual([detail]);
    await board.render({ board: after });
    expect(places(board)).toEqual(["Proposal stage"]);
    expect(board.convex.watched()).toEqual([]);
    await board.unmount();
  });

  test("Another search keeps no moved card, and a late answer changes nothing in it", async () => {
    let answer = noop;
    const board = await mount({
      board: before,
      moveSalesPipelineStage: () =>
        new Promise((resolve) => {
          answer = () => act(async () => resolve({}));
        }),
    });
    await board.move("i2", "Proposal");
    await board.render({ board: sent({ Proposal: [other] }, "cement") });
    expect(places(board)).toEqual([]);
    await answer();
    expect(places(board)).toEqual([]);
    expect(places(board, "p1")).toEqual(["Proposal stage"]);
    await board.unmount();
  });
});

describe("Pipeline board states", () => {
  test("A phone shows one stage, without folding or dragging, and keeps the move menu", async () => {
    phone = true;
    const board = await mount();
    const sections = () =>
      [...board.container.querySelectorAll('section[aria-label$=" stage"]')].map((node) =>
        node.getAttribute("aria-label")
      );
    expect(sections()).toEqual(["Inquiry stage"]);
    expect(board.button("Fold Inquiry")).toBeUndefined();
    expect(board.container.querySelector("[aria-roledescription]")).toBeNull();
    await board.showDetails("i1");
    expect(board.card("i1").querySelector('[role="combobox"]')).not.toBeNull();
    await board.click("Open Lumina Lighting");
    expect(board.opened[0].order).toEqual(["i1", "i2"]);
    await board.render({ pickedStage: "Negotiation" });
    expect(sections()).toEqual(["Negotiation stage"]);
    await board.unmount();
  });

  test("On a phone, focus goes to the next card in the stage, and from the last one to its heading", async () => {
    phone = true;
    const board = await mount();
    await board.move("i1", "Proposal");
    expect(board.card("i1")).toBeNull();
    await until(() => document.activeElement !== document.body);
    expect(document.activeElement).toBe(board.button("Open Lumina Lighting"));
    await board.move("i2", "Proposal");
    expect(board.card("i2")).toBeNull();
    await until(() => document.activeElement !== document.body);
    expect(document.activeElement).toBe(board.stage("Inquiry").querySelector("h3"));
    await board.unmount();
  });

  test("Loading shows card shapes and no counts of nothing", async () => {
    const board = await mount({ more: { awaiting: true }, rows: [], totals: null });
    expect(board.container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(board.container.querySelectorAll("[data-skeleton-card]").length).toBeGreaterThan(4);
    expect(board.container.textContent).not.toContain("No queries");
    expect(board.stage("Inquiry").querySelector("h3").textContent).toBe("Inquiry");
    await board.unmount();
  });

  test("An empty board is one line, and says when filters emptied it", async () => {
    const empty = { rows: [], totals: null };
    const board = await mount(empty);
    expect(board.container.textContent).toContain("No queries in the pipeline yet.");
    expect(board.stage("Inquiry")).toBeNull();
    await board.render({ filtersActive: true, totalsHidden: true });
    expect(board.container.textContent).toContain("No queries match these filters.");
    expect(board.button("Clear filters")).not.toBeUndefined();
    // A stage that is folded or not on the phone's screen was not asked, so it may hold a match.
    const { Inquiry } = pipelineBoardData({ model: modules.model, rows: [] }).feeds;
    await board.render({ board: { feeds: { Inquiry }, rows: [], scope: "test" } });
    expect(board.stage("Inquiry").textContent).toContain("No queries here");
    await board.unmount();
  });
});

describe("Pipeline rendering cost", () => {
  const FACE = "PipelineCardFace";
  const many = () =>
    Array.from({ length: 50 }, (_, index) =>
      row(`m${index}`, `Client ${index}`, STAGE_NAMES[index % 3])
    );

  test("Moving, folding and opening redraw only the cards they touch", async () => {
    let settle = noop;
    renders.take();
    const board = await mount({
      moveSalesPipelineStage: () =>
        new Promise((resolve) => {
          settle = resolve;
        }),
      rows: many(),
    });
    expect(renders.take()[FACE]).toBe(50);

    await board.showDetails("m0");
    expect(renders.take()[FACE]).toBe(1);
    const select = board.card("m0").querySelector('[role="combobox"]');
    act(() => select.focus());
    await act(async () =>
      select.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown" }))
    );
    await until(() => stageOption(select, "Proposal"));
    renders.take();
    await act(async () => stageOption(select, "Proposal").click());
    // Time for a second card to be drawn, which must not happen.
    await aMoment();
    expect(renders.take()[FACE]).toBe(1);
    await act(async () => {
      settle({});
      await tick();
    });
    // The server sends every row again as a new object.
    const settled = () =>
      many().map((item) => (item.id === "m0" ? { ...item, leadStage: "Proposal" } : item));
    await board.render({ rows: settled() });
    expect(renders.take()[FACE] ?? 0).toBeLessThanOrEqual(1);

    await board.click("Fold Negotiation");
    expect(renders.take()[FACE] ?? 0).toBe(0);
    await board.render({ current: { id: "m3", kind: "query" }, rows: settled() });
    expect(renders.take()[FACE]).toBe(1);

    const card = board.card("m3");
    act(() => card.focus());
    await act(async () =>
      card.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, code: "Space", key: " " }))
    );
    await aMoment();
    // The one drawn is the copy that travels with the pointer, and it looks like its card.
    expect(renders.take()[FACE]).toBeLessThanOrEqual(2);
    const copy = board.container.querySelector("[inert]");
    expect(copy.textContent).toBe(card.textContent);
    await send([[document, key("Escape")]]);
    await board.unmount();
  });
});
