import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { closeDueSoonPage, openDueSoonPage, showDueSoon } from "@/lib/portal/dueSoonReads";

let ReportsView;

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/portal/reports",
});

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Element = dom.window.Element;
  globalThis.Node = dom.window.Node;
  globalThis.Event = dom.window.Event;
  globalThis.MouseEvent = dom.window.MouseEvent;
  globalThis.KeyboardEvent = dom.window.KeyboardEvent;
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  ({ ReportsView } = await import("./ReportsView"));
});

afterAll(() => dom.window.close());

const REPORT = {
  locationHeadcount: [
    { count: 17, id: "Mumbai", location: "Mumbai" },
    { count: 13, id: "Kolkata", location: "Kolkata" },
  ],
  revenueByType: [
    { count: 79, queryType: "Cement", revenue: 400_000 },
    { count: 65, queryType: "FIT", revenue: 100_000 },
    { count: 2, queryType: "B2B", revenue: 0 },
  ],
  summary: {
    confirmedQueries: 104,
    confirmedRevenue: 180_000,
    lostQueries: 94,
    totalPipelineBudget: 500_000,
  },
};

async function mount(props) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<ReportsView {...props} />));
  return {
    container,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

const tableRows = (table) =>
  [...table.querySelectorAll("tbody tr")].map((row) =>
    [...row.querySelectorAll("td")].map((cell) => cell.textContent.replaceAll("\u00a0", " "))
  );

describe("ReportsView", () => {
  test("lets Due soon read once the report is there", async () => {
    let reads = 0;
    openDueSoonPage("/portal/reports", null);
    const hide = showDueSoon({
      day: "2026-12-05",
      read: () => {
        reads += 1;
        return Promise.reject(new Error("Not needed here"));
      },
      viewer: "asha",
    });
    const loading = await mount({ report: undefined });
    expect(reads).toBe(0);
    const ready = await mount({ report: REPORT });
    expect(reads).toBe(1);
    hide();
    closeDueSoonPage();
    await loading.unmount();
    await ready.unmount();
  });

  test("leads with the server's figures and keeps every row of both lists", async () => {
    const view = await mount({ report: REPORT });
    const figures = [...view.container.querySelectorAll('[data-slot="portal-figure"]')].map(
      (figure) => figure.textContent.replaceAll("\u00a0", " ")
    );
    expect(figures).toEqual([
      "Pipeline budgetINR 5,00,000",
      "Total revenueINR 1,80,000",
      "Confirmed / lost104/94",
    ]);
    const [revenue, headcount] = view.container.querySelectorAll("table");
    expect(tableRows(revenue)).toEqual([
      ["Cement", "INR 4,00,000", "79"],
      ["FIT", "INR 1,00,000", "65"],
      ["B2B", "INR 0", "2"],
    ]);
    expect(tableRows(headcount)).toEqual([
      ["Mumbai", "17"],
      ["Kolkata", "13"],
    ]);
    await view.unmount();
  });

  test("names only confirmed queries for a reader who counts no others", async () => {
    const view = await mount({
      report: {
        ...REPORT,
        summary: { ...REPORT.summary, confirmedOnly: true, lostQueries: 0 },
      },
    });
    const text = view.container.textContent.replaceAll("\u00a0", " ");
    expect(text).toContain("Confirmed budgetINR 5,00,000");
    expect(text).toContain("Confirmed queries104");
    expect(text).toContain("Confirmed budget by query type");
    expect([...view.container.querySelectorAll("th")].map((cell) => cell.textContent)).toContain(
      "Confirmed Budget"
    );
    expect(text.toLowerCase()).not.toContain("lost");
    expect(text).not.toContain("Pipeline");
    await view.unmount();
  });

  test("draws each budget against the largest one, outside the accessible text", async () => {
    const view = await mount({ report: REPORT });
    const bars = [...view.container.querySelectorAll('table [data-slot="budget-bar"]')];
    expect(bars.map((bar) => bar.style.width)).toEqual(["100%", "25%", "0%"]);
    expect(bars.every((bar) => bar.closest('[aria-hidden="true"]'))).toBe(true);
    await view.unmount();
  });

  test("says that dates leave the headcount alone only while dates are set", async () => {
    const note = "The dates do not change this.";
    const all = await mount({ report: REPORT });
    expect(all.container.textContent).not.toContain(note);
    await all.unmount();
    const dated = await mount({ report: REPORT, revenueFiltered: true });
    expect(dated.container.textContent).toContain(note);
    await dated.unmount();
  });

  test("says that the totals are not ready, and what they leave out until then", async () => {
    const mountWith = async (complete, cut) => {
      const view = await mount({
        report: { ...REPORT, aggregateCoverage: { complete, detailRowLimit: 240 }, cut },
      });
      const { textContent } = view.container;
      await view.unmount();
      return textContent;
    };
    const updating = "Some totals are still updating";
    const newest = "only the newest 240 queries and the newest 240 invoices";
    const ready = await mountWith(true, { headcount: false, totals: false });
    expect(ready).not.toContain(updating);
    expect(ready).not.toContain("Only the first");
    const whole = await mountWith(false, { headcount: false, totals: false });
    expect(whole).toContain(updating);
    expect(whole).not.toContain(newest);
    const short = await mountWith(false, { headcount: true, totals: true });
    expect(short).toContain(updating);
    expect(short).toContain(newest);
    expect(short).toContain("Only the first 240 staff records.");
  });

  test("shows the page's shape and no figure while the report loads", async () => {
    const view = await mount({});
    expect(view.container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(view.container.textContent).toContain("Pipeline budget");
    expect(view.container.textContent).not.toContain("INR");
    expect(view.container.textContent).not.toContain("No query revenue yet.");
    await view.unmount();
  });
});
