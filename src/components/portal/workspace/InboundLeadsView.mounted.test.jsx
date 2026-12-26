import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { act } from "react";
import {
  click,
  closeTestBrowser,
  drawerText,
  endPage,
  openListPage,
  openTestBrowser,
  press,
  server,
  until,
} from "../record/recordListTestPage";

const LIST = "crm/inboundQueryIntents:list";
const READ = "crm/inboundQueryIntents:getForSales";
const NOTIFICATION_LINK = "?open=inboundIntent&id=lead-1";

const lead = (fields) => ({
  _creationTime: 1,
  _id: "lead-1",
  clientName: "A Traveller",
  consentAt: 1,
  createdAt: 1,
  notes: "Short source note",
  paxCount: 2,
  source: "Citius Concierge",
  status: "pending",
  ...fields,
});

const openPage = (search = NOTIFICATION_LINK) =>
  openListPage({ path: "/portal/inbound-leads", roles: ["Sales"], search, view: "inbound-leads" });

function serve(row) {
  server.pages = { [LIST]: row ? [row] : [] };
  server.reads = { [READ]: () => row ?? null };
}

/** The lead has left the Pending list by the time its command answers, as it does on the server. */
function answerWith(page, result, fields) {
  server.onCall = async () => {
    server.pages = { [LIST]: [] };
    server.reads = { [READ]: () => lead(fields) };
    await act(() => page.redraw());
    return result;
  };
}

function type(field, value) {
  const prototype = Object.getPrototypeOf(field);
  return act(() => {
    Object.getOwnPropertyDescriptor(prototype, "value").set.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const question = () => document.querySelector('[role="alertdialog"]');

beforeAll(openTestBrowser);
afterAll(closeTestBrowser);
beforeEach(() => {
  serve(lead());
  server.onCall = () => undefined;
  window.localStorage.clear();
});
afterEach(endPage);

describe("the list", () => {
  test("Says it is empty, and does not say a search found nothing", async () => {
    serve();
    const page = await openPage("");
    expect(page.main.textContent).toContain("No pending inbound leads yet.");
    expect(page.main.textContent).not.toContain("No matches.");
    expect(page.drawer()).toBeNull();
  });

  test("Says nothing matches a search and offers to clear it", async () => {
    serve();
    const page = await openPage("");
    const search = page.main.querySelector('input[aria-label="Search inbound leads"]');
    expect(page.button("Clear filters", page.main)).toBeUndefined();

    await type(search, "nobody");
    // The list follows once typing pauses.
    await until(() => page.main.textContent.includes("No matches."));
    expect(page.main.textContent).toContain("No matches. Adjust or clear filters.");
    expect(page.main.textContent).not.toContain("No pending inbound leads yet.");

    await click(page.button("Clear filters", page.main));
    expect(search.value).toBe("");
    expect(page.main.textContent).toContain("No pending inbound leads yet.");
  });

  test("Shows a loading state, not the empty copy, before the first page arrives", async () => {
    server.pages = { [LIST]: "loading" };
    const page = await openPage("");
    expect(page.main.textContent).not.toContain("No pending inbound leads yet.");
    expect(page.main.textContent).not.toContain("No matches.");
    expect(page.main.textContent).not.toContain("0 loaded");
    expect(page.main.querySelector('[aria-busy="true"]')).not.toBeNull();
  });
});

describe("the lead in the drawer", () => {
  test("Shows canonical Sacred Bharat context without generated plan or progress data", async () => {
    serve(
      lead({
        notes: undefined,
        sacredBharatContext: { entryPoint: "journey_planner", templeId: "kashi-vishwanath" },
        source: "Sacred Bharat",
      })
    );
    const page = await openPage();
    expect(drawerText(page)).toContain("Sacred planning context");
    expect(drawerText(page)).toContain("Journey Planner · Kashi Vishwanath & Varanasi");
    expect(drawerText(page)).not.toContain("Soul Score");
  });

  test("Keeps over-limit source notes visible and requires compliant Query Notes", async () => {
    const words = (word) => Array.from({ length: 31 }, (_, index) => `${word}${index}`).join(" ");
    serve(lead({ notes: words("source") }));
    const page = await openPage();
    const notes = page.drawer().querySelector("textarea");
    expect(drawerText(page)).toContain(words("source"));
    expect(notes.value).toBe("");
    expect(drawerText(page)).toContain("Source notes exceed the 30-word Query Notes limit");

    await type(notes, words("query"));
    await click(page.button("Convert to Query"));
    expect(server.calls).toEqual([]);
    expect(notes.getAttribute("aria-invalid")).toBe("true");
    expect(drawerText(page)).toContain("Query Notes must be 30 words or fewer");
  });

  test("Converts with what was typed, then shows the outcome and keeps the focus", async () => {
    const page = await openPage();
    answerWith(page, { queryCode: "Q-0042" }, { status: "converted", triagedAt: 1 });
    await type(page.drawer().querySelector('input[name="paxCount"]'), "12");
    await click(page.button("Convert to Query"));

    expect(server.calls).toHaveLength(1);
    expect(server.calls[0]).toMatchObject({
      args: {
        clientName: "A Traveller",
        intentId: "lead-1",
        notes: "Short source note",
        paxCount: 12,
        queryType: "FIT",
        travelType: "International Travel",
      },
      name: "crm/inboundQueryIntents:convertToQuery",
    });
    expect(drawerText(page)).toContain("Q-0042 created and linked to this inbound lead.");
    expect(drawerText(page)).toContain("This lead is already converted.");
    expect(page.button("Convert to Query")).toBeUndefined();
    expect(page.drawer().contains(document.activeElement)).toBe(true);

    // Nothing is left to lose.
    await click(page.button("Close lead"));
    expect(question()).toBeNull();
    await until(() => !page.drawer());
  });

  test("Dismisses with the bounded default reason and keeps the recorded outcome", async () => {
    const page = await openPage();
    answerWith(
      page,
      { status: "dismissed" },
      {
        dismissalReason: "not_qualified",
        status: "dismissed",
        triagedAt: Date.parse("2026-08-12T12:00:00.000Z"),
      }
    );
    // Both words have a place in the button, so it keeps its width while it saves.
    expect(page.button("Dismiss lead").querySelector("[data-label]").dataset.label).toBe("Saving…");
    await click(page.button("Dismiss lead"));
    expect(server.calls).toEqual([
      {
        args: { dismissalReason: "not_qualified", intentId: "lead-1" },
        name: "crm/inboundQueryIntents:dismiss",
      },
    ]);
    expect(drawerText(page)).toContain(
      "Lead dismissed. Its consent and source record remain available."
    );
    expect(drawerText(page)).toContain("Reason: Not qualified.");
    expect(drawerText(page)).toContain("Outcome recorded: 12/08/2026.");
  });

  test("Keeps the form and says why when a command fails", async () => {
    const page = await openPage();
    server.onCall = () => Promise.reject(new Error("Pax must be at least 1"));
    const client = page.drawer().querySelector('input[name="clientName"]');
    await type(client, "Asha Mills");
    await click(page.button("Convert to Query"));
    expect(page.drawer().querySelector('[role="alert"]').textContent).toBe(
      "Pax must be at least 1"
    );
    expect(client.value).toBe("Asha Mills");
  });

  test("Asks before typed text is lost", async () => {
    const page = await openPage();
    await type(page.drawer().querySelector('input[name="clientName"]'), "Asha Mills");
    await click(page.button("Close lead"));
    expect(question().textContent).toContain("Discard changes?");
    await press("Escape");
    await until(() => !question());
    expect(page.drawer().querySelector('input[name="clientName"]').value).toBe("Asha Mills");
  });
});
