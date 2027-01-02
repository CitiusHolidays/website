import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { emptyPostTourReport } from "@convex/lib/postTourReportContent";
import { ConvexError } from "convex/values";
import { JSDOM } from "jsdom";
import { act } from "react";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citius.test",
});
let createRoot, PostTourReportForm, ReportDocument, root;
const noSubmit = () => {
  throw new Error("Draft save must not submit");
};
beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  for (const name of [
    "window",
    "document",
    "HTMLElement",
    "HTMLInputElement",
    "HTMLTextAreaElement",
    "HTMLSelectElement",
    "Element",
    "Node",
    "Event",
    "MouseEvent",
    "MutationObserver",
    "HTMLButtonElement",
    "KeyboardEvent",
    "navigator",
    "requestAnimationFrame",
    "cancelAnimationFrame",
  ]) {
    globalThis[name] = dom.window[name] ?? dom.window;
  }
  globalThis.getComputedStyle = dom.window.getComputedStyle;
  globalThis.PointerEvent = dom.window.MouseEvent;
  const ignore = () => null;
  globalThis.ResizeObserver = class {
    disconnect = ignore;
    observe = ignore;
    unobserve = ignore;
  };
  ({ createRoot } = await import("react-dom/client"));
  ({ PostTourReportForm } = await import("./StructuredPostTourReport"));
  ({ ReportDocument } = await import("./ReportDocument"));
});
afterEach(async () => {
  if (root) {
    await act(() => root.unmount());
  }
  root = null;
  document.body.replaceChildren();
});
afterAll(() => dom.window.close());
function fixture(key) {
  return {
    archived: [],
    canPrepare: true,
    initial: emptyPostTourReport({
      client: "Synthetic group",
      destination: "Jaipur",
      endDate: "2026-10-04",
      guests: 20,
      startDate: "2026-10-01",
      tourManager: "Synthetic manager",
    }),
    jobCardId: `job-${key}`,
    jobCode: "JC-REPORT",
    report: null,
    viewerKey: key,
    viewerName: "Synthetic Operations",
  };
}
async function mount(
  workspace,
  onSaveDraft,
  onReadReport = noSubmit,
  report = null,
  onSubmitReport = noSubmit
) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(() =>
    root.render(
      <PostTourReportForm
        onReadReport={onReadReport}
        onSaveDraft={onSaveDraft}
        onSubmitReport={onSubmitReport}
        report={report}
        viewerKey={workspace.viewerKey}
        workspace={workspace}
      />
    )
  );
  return host;
}
function control(host, label) {
  return [...host.querySelectorAll("label")].find((row) => row.textContent.startsWith(label))
    ?.control;
}
function button(host, label) {
  return [...host.querySelectorAll("button")].find((row) => row.textContent === label);
}
async function fill(node, value) {
  await act(() => {
    const prototypes = {
      SELECT: dom.window.HTMLSelectElement.prototype,
      TEXTAREA: dom.window.HTMLTextAreaElement.prototype,
    };
    const proto = prototypes[node.tagName] ?? dom.window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(node, value);
    node.dispatchEvent(
      new dom.window.Event(node.tagName === "SELECT" ? "change" : "input", { bubbles: true })
    );
  });
}
async function choose(trigger, label) {
  await act(async () => {
    trigger.click();
    await new Promise((done) => setTimeout(done, 20));
  });
  const option = [...document.querySelectorAll('[role="option"]')].find(
    (row) => row.textContent === label
  );
  await act(async () => {
    option.click();
    await new Promise((done) => setTimeout(done, 20));
  });
}
test("supplier 1–2 reveals only its required follow-up; good and N.A. ratings remove it", async () => {
  const host = await mount(fixture("supplier"), async () => ({ id: "report", revision: 1 }));
  const followUps = () => host.querySelectorAll('[data-report-section="4"] textarea');
  const hotel = () => host.querySelector('[data-report-section="4"] [role="combobox"]');
  expect(followUps()).toHaveLength(0);
  await choose(hotel(), "2");
  expect(followUps()).toHaveLength(1);
  expect(followUps()[0].required).toBe(true);
  await choose(hotel(), "4");
  expect(followUps()).toHaveLength(0);
  await choose(hotel(), "1 · Poor");
  expect(followUps()).toHaveLength(1);
  await choose(hotel(), "N.A.");
  expect(followUps()).toHaveLength(0);
});
test("failed save restores editing and keeps the exact draft, then retries using the same expected identity", async () => {
  const calls = [];
  const save = (args) => {
    calls.push(args);
    return Promise.reject(new Error("Synthetic save failure"));
  };
  const host = await mount(fixture("failure"), save);
  await fill(control(host, "Client / Company"), "Retain this changed client");
  await act(async () => {
    button(host, "Save draft").click();
    await Promise.resolve();
  });
  expect(control(host, "Client / Company").value).toBe("Retain this changed client");
  expect(control(host, "Client / Company").disabled).toBe(false);
  expect(host.querySelector('[role="alert"]').textContent).toContain("Synthetic save failure");
  await act(async () => {
    button(host, "Save draft").click();
    await Promise.resolve();
  });
  expect(calls).toHaveLength(2);
  expect(calls[1]).toEqual(calls[0]);
});
test("pending save locks all fieldsets and duplicate clicks, without submitting", async () => {
  let resolve;
  let calls = 0;
  const save = () => {
    calls += 1;
    return new Promise((done) => {
      resolve = done;
    });
  };
  const host = await mount(fixture("pending"), save);
  await act(async () => {
    button(host, "Save draft").click();
    button(host, "Save draft").click();
    await Promise.resolve();
  });
  expect(calls).toBe(1);
  expect(host.querySelector("form > fieldset").disabled).toBe(true);
  expect(button(host, "Submit report").disabled).toBe(true);
  await act(async () => {
    resolve({ id: "report-pending", revision: 1 });
    await Promise.resolve();
  });
  expect(host.querySelector("form > fieldset").disabled).toBe(false);
  expect(host.querySelector('[role="status"]').textContent).toBe(
    "Draft saved. No submission alert has been sent."
  );
});
test("a tick made while the draft saves is not taken, by a click or by Space", async () => {
  let resolve;
  const save = () =>
    new Promise((done) => {
      resolve = done;
    });
  const host = await mount(fixture("ticks"), save);
  const boxes = () => [...host.querySelectorAll('[role="checkbox"]')];
  const ticked = () => boxes().filter((box) => box.getAttribute("aria-checked") === "true").length;
  const space = (box) => {
    box.focus();
    for (const name of ["keydown", "keyup"]) {
      box.dispatchEvent(
        new dom.window.KeyboardEvent(name, { bubbles: true, cancelable: true, key: " " })
      );
    }
  };
  expect(boxes()).toHaveLength(18);
  await act(async () => boxes()[0].click());
  await act(async () => space(boxes()[1]));
  expect(ticked()).toBe(2);
  await act(async () => button(host, "Save draft").click());
  await act(async () => boxes()[2].click());
  await act(async () => space(boxes()[3]));
  expect(ticked()).toBe(2);
  await act(async () => resolve({ id: "report-ticks", revision: 1 }));
  await act(async () => boxes()[2].click());
  expect(ticked()).toBe(3);
});
test("unsaved navigation draft is scoped to the same staff and Job Card", async () => {
  const workspace = fixture("navigation");
  let host = await mount(workspace, async () => ({ id: "report", revision: 1 }));
  await fill(control(host, "Client / Company"), "Private local draft");
  await act(() => root.unmount());
  root = null;
  host = await mount(workspace, async () => ({ id: "report", revision: 1 }));
  expect(control(host, "Client / Company").value).toBe("Private local draft");
  expect(
    [...host.querySelectorAll("label")].find(
      (row) => row.htmlFor === control(host, "Client / Company").id
    ).textContent
  ).toBe("Client / Company *");
  await act(() => root.unmount());
  root = null;
  host = await mount({ ...workspace, viewerKey: "different-staff" }, async () => ({
    id: "report",
    revision: 1,
  }));
  expect(control(host, "Client / Company").value).toBe("Synthetic group");
});
test("submitted read-only view shows the stored snapshot without save or submission controls", async () => {
  const workspace = fixture("reader");
  const content = {
    ...workspace.initial,
    tour: { ...workspace.initial.tour, client: "Submitted client snapshot" },
  };
  const report = {
    canArchive: false,
    canEdit: false,
    canRestore: false,
    content,
    id: "submitted",
    preparedBy: "Server-derived manager",
    revision: 2,
    status: "submitted",
    submittedAt: Date.UTC(2026, 9, 21),
    updatedAt: 1,
  };
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(() =>
    root.render(
      <ReportDocument content={content} report={report} viewerName={workspace.viewerName} />
    )
  );
  const client = [...host.querySelectorAll("dt")].find(
    (row) => row.textContent === "Client / Company"
  );
  expect(client.nextElementSibling.textContent).toBe("Submitted client snapshot");
  expect(host.querySelector("form, input, textarea, button")).toBeNull();
  expect(host.textContent).toContain("Server-derived manager");
  expect(host.textContent).not.toContain(workspace.viewerName);
});

test("a report that a colleague saved meanwhile: both are told and kept, and the next press saves", async () => {
  const workspace = fixture("clash");
  const stored = structuredClone(workspace.initial);
  stored.tour.client = "Their group";
  stored.tour.destination = "Udaipur";
  const calls = [];
  const host = await mount(
    workspace,
    (args) => {
      calls.push(args);
      return args.expectedRevision === 4
        ? Promise.resolve({ id: "report-theirs", revision: 5 })
        : Promise.reject(
            new ConvexError(
              "Somebody else changed this report while you had it open. Copy what you wrote, reload the page to see their version, then add yours and save."
            )
          );
    },
    async () => ({
      ...workspace,
      report: { content: stored, id: "report-theirs", revision: 4, status: "draft" },
    })
  );
  await fill(control(host, "Client / Company"), "My group");
  await act(async () => button(host, "Save draft").click());
  expect(host.querySelector('[role="alert"]').textContent).toContain("Press the button again");
  expect(control(host, "Client / Company").value).toBe("My group");
  expect(control(host, "Destination").value).toBe("Udaipur");
  const told = () => host.querySelector('[aria-label="What your colleague answered"]');
  expect(told().textContent).toContain("Client / CompanyTheir group");
  await act(async () => button(host, "Save draft").click());
  expect(calls[1]).toMatchObject({
    content: { tour: { client: "My group", destination: "Udaipur" } },
    expectedRevision: 4,
    reportId: "report-theirs",
  });
  expect(host.querySelector('[role="status"]').textContent).toContain("Draft saved.");
  expect(told()).toBeNull();
});

const REFUSED =
  "Somebody else changed this report while you had it open. Copy what you wrote, reload the page to see their version, then add yours and save.";
/** A stored report that Ravi writes in, and the form of Asha on it. */
function desk(key) {
  const workspace = fixture(key);
  const server = {
    calls: [],
    content: workspace.initial,
    id: "report-1",
    reads: true,
    revision: 1,
  };
  const ravi = (tour) => {
    server.content = { ...server.content, tour: { ...server.content.tour, ...tour } };
    server.revision += 1;
  };
  const report = () =>
    server.id && {
      content: server.content,
      id: server.id,
      revision: server.revision,
      status: "draft",
    };
  const open = () =>
    mount(
      workspace,
      (args) => {
        server.calls.push(args);
        if (args.expectedRevision !== (server.id ? server.revision : 0)) {
          return Promise.reject(new ConvexError(REFUSED));
        }
        server.content = args.content;
        server.revision = args.expectedRevision + 1;
        server.id ??= "report-2";
        return Promise.resolve({ id: server.id, revision: server.revision });
      },
      () =>
        server.reads
          ? Promise.resolve({ ...workspace, report: report() })
          : Promise.reject(new Error("offline")),
      report()
    );
  return { open, ravi, server };
}
const listed = (host) =>
  host.querySelector('[aria-label="What your colleague answered"]')?.textContent ?? "";
const said = (host) => host.querySelector('form [role="alert"]')?.textContent ?? "";
const pressSave = (host) => act(async () => button(host, "Save draft").click());
const clientOf = ({ content }) => content.tour.client;

/** Asha and Ravi both answer who the client is, and Asha was told once. */
async function afterOneClash(key) {
  const both = desk(key);
  const host = await both.open();
  await fill(control(host, "Client / Company"), "My group");
  both.ravi({ client: "Their group" });
  await pressSave(host);
  expect(listed(host)).toContain("Their group");
  return { ...both, host };
}

test("a second clash elsewhere keeps the first answer of the colleague in the list", async () => {
  const { host, ravi, server } = await afterOneClash("again");
  ravi({ destination: "Udaipur" });
  await pressSave(host);
  expect(listed(host)).toContain("Their group");
  expect(said(host)).toContain("theirs is listed at the end of the form");
  expect(clientOf(server)).toBe("Their group");
  await pressSave(host);
  expect(server.content.tour).toMatchObject({ client: "My group", destination: "Udaipur" });
  expect([listed(host), said(host)]).toEqual(["", ""]);
});

test("whoever leaves after a clash and comes back is told again before anything is written over", async () => {
  const { open, server } = await afterOneClash("return");
  await act(() => root.unmount());
  root = null;
  const host = await open();
  expect(control(host, "Client / Company").value).toBe("My group");
  expect(listed(host)).toContain("Their group");
  expect(said(host)).toContain("theirs is listed at the end of the form");
  await pressSave(host);
  expect(clientOf(server)).toBe("My group");
});

test.each([
  ["changes that answer once more", "Their other group", "Their other group"],
  ["puts it back to what it was", "Synthetic group", "Synthetic group"],
  ["writes what she has", "My group", ""],
])("the colleague %s: the list says what is stored now", async (_what, client, shown) => {
  const { host, ravi, server } = await afterOneClash(`then-${client}`);
  ravi({ client });
  await pressSave(host);
  expect(listed(host)).toContain(shown);
  expect(listed(host)).not.toContain("Their group");
  expect(clientOf(server)).toBe(client);
  await pressSave(host);
  expect(clientOf(server)).toBe("My group");
});

test("taking the colleague's answer ends it, and a later one of theirs comes in by itself", async () => {
  const { host, ravi, server } = await afterOneClash("taken");
  await fill(control(host, "Client / Company"), "Their group");
  expect(listed(host)).toBe("");
  ravi({ client: "Their last word" });
  await pressSave(host);
  expect(control(host, "Client / Company").value).toBe("Their last word");
  await pressSave(host);
  expect(clientOf(server)).toBe("Their last word");
});

test("a report that is archived after a clash: a new one starts with all that is in the form", async () => {
  const { host, ravi, server } = await afterOneClash("archived");
  ravi({ destination: "Udaipur" });
  await pressSave(host);
  server.id = null;
  await pressSave(host);
  expect(said(host)).toContain("Somebody archived this report");
  expect(listed(host)).toBe("");
  expect(control(host, "Destination").value).toBe("Udaipur");
  await pressSave(host);
  expect(server.id).toBe("report-2");
  expect(server.content.tour).toMatchObject({ client: "My group", destination: "Udaipur" });
});

test("when the stored report cannot be read nothing is saved, and the next press tells", async () => {
  const { host, ravi, server } = await afterOneClash("unread");
  ravi({ client: "Their other group" });
  server.reads = false;
  await pressSave(host);
  expect(said(host)).toContain("Copy what you wrote");
  expect(clientOf(server)).toBe("Their other group");
  server.reads = true;
  await pressSave(host);
  expect(listed(host)).toContain("Their other group");
  expect(clientOf(server)).toBe("Their other group");
});

test("a colleague who saves between the two steps of a submit: nothing is sent, and the words say so", async () => {
  const workspace = fixture("between");
  const whole = {
    ...workspace.initial,
    assessment: { learnings: "Start early", rating: 8, repeat: "Yes", status: "Good" },
    closure: {
      additionalCost: "No",
      billing: "Completed",
      budgetVariation: "No",
      pendingDetails: "",
      refundPending: "No",
    },
    highlights: "The boat",
    performance: { handling: 4, itinerary: 4, overall: 4, satisfaction: 4, services: 4 },
    suppliers: workspace.initial.suppliers.map((supplier) => ({ ...supplier, rating: "na" })),
  };
  const report = { content: whole, id: "report-1", revision: 1, status: "draft" };
  const theirs = { ...whole, highlights: "The fort" };
  const host = await mount(
    workspace,
    () => Promise.resolve({ id: "report-1", revision: 2 }),
    () => Promise.resolve({ ...workspace, report: { ...report, content: theirs, revision: 3 } }),
    report,
    () => Promise.reject(new ConvexError(REFUSED))
  );
  await act(async () => button(host, "Submit report").click());
  await act(async () => new Promise((done) => setTimeout(done, 20)));
  expect(said(host)).toContain("Your answers are saved");
  expect(said(host)).toContain("not submitted yet");
  expect(control(host, "What were the three biggest highlights").value).toBe("The fort");
});
