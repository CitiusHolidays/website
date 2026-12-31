import { afterAll, afterEach, beforeAll, describe, expect, jest, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { JSDOM } from "jsdom";
import { act, useEffect } from "react";

/** The pause after the last key: shorter from the fourth letter on. */
const DELAY = 150;
const WORD_DELAY = 90;
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citius.test/portal/travellers",
});
const noop = () => undefined;
const mutation = async () => "saved";
const savedViewInputs = [];
const createSavedView = (input) => {
  savedViewInputs.push(input);
  return Promise.resolve("saved");
};

function traveller(id, fullName, extra = {}) {
  return { callingStatus: "Called", fullName, id, ...extra };
}
const TRAVELLERS = [
  traveller("t-asha", "Asha Rao"),
  traveller("t-bela", "Bela Kapoor"),
  traveller("t-keral", "Kerala Nair", { callingStatus: "Pending" }),
];

/** The server: each new search waits until the test answers it. */
const server = {
  answered: new Map(),
  listSearches: [],
  readiness: true,
  reset() {
    this.answered = new Map();
    this.listSearches = [];
    this.readiness = true;
    this.trips = new Map();
  },
  /** Job Cards whose people come a page at a time, as the real list gives them. */
  trips: new Map(),
};
const LOADING = { loadMore: noop, results: [], status: "LoadingFirstPage" };
const READY = new Map(
  [true, false].map((ready) => [
    ready,
    { tables: { jobCards: ready, proposals: ready, queries: ready, travellers: ready } },
  ])
);

function answer(args) {
  const term = (args.search ?? "").toLowerCase();
  return {
    loadMore: noop,
    results: TRAVELLERS.filter(
      (row) =>
        row.fullName.toLowerCase().includes(term) &&
        (!args.callingStatus || row.callingStatus === args.callingStatus)
    ),
    status: "Exhausted",
  };
}

const guestOf = (jobCardId, index) =>
  traveller(
    `${jobCardId}-${index + 1}`,
    `Guest ${jobCardId} ${String(index + 1).padStart(4, "0")}`,
    {
      callingStatus: index % 2 === 0 ? "Called" : "Pending",
      jobCardId,
    }
  );

/** One reading of a trip: `loadMore` only asks, and `deliver` lets the page that was asked for arrive. */
function openTrip(size, { callingStatus, jobCardId, search = "" }) {
  const people = Array.from({ length: size }, (_, index) => guestOf(jobCardId, index)).filter(
    (row) =>
      (!callingStatus || row.callingStatus === callingStatus) &&
      row.fullName.toLowerCase().includes(search.toLowerCase())
  );
  const trip = { asked: 50, loads: [], page: LOADING };
  const loadMore = (count) => {
    trip.asked = count;
    trip.loads.push(count);
    trip.page = { ...trip.page, status: "LoadingMore" };
  };
  trip.deliver = () => {
    const readTo = trip.page.results.length + trip.asked;
    const results = people.slice(0, readTo);
    trip.asked = 0;
    trip.page = {
      loadMore,
      results,
      // As the real server does: a full page never says that it was the last one.
      status: readTo <= people.length ? "CanLoadMore" : "Exhausted",
    };
  };
  return trip;
}

function useMockPaginatedQuery(reference, args) {
  if (getFunctionName(reference) !== "crm/travellers:listPage" || args === "skip") {
    return LOADING;
  }
  const key = JSON.stringify(args);
  if (server.listSearches.at(-1)?.key !== key) {
    server.listSearches.push({ args, key });
  }
  const size = server.trips.get(args.jobCardId);
  if (size !== undefined && !server.answered.has(key)) {
    server.answered.set(key, openTrip(size, args));
  }
  const answered = server.answered.get(key);
  return answered?.page ?? answered ?? LOADING;
}

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  for (const key of [
    "window",
    "document",
    "HTMLElement",
    "Element",
    "Node",
    "Event",
    "MouseEvent",
    "FocusEvent",
    "KeyboardEvent",
    "CompositionEvent",
    "HTMLInputElement",
    "InputEvent",
    "MutationObserver",
  ]) {
    globalThis[key] = key === "window" ? dom.window : dom.window[key];
  }
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  window.matchMedia = () => ({
    addEventListener: noop,
    addListener: noop,
    matches: false,
    removeEventListener: noop,
    removeListener: noop,
  });
  mock.module("next/navigation", () => ({
    usePathname: () => "/portal/travellers",
    useRouter: () => ({ prefetch: noop, push: noop, replace: noop }),
  }));
  mock.module("convex/react", () => ({
    useAction: () => mutation,
    useConvex: () => undefined,
    useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
    useMutation: (reference) =>
      getFunctionName(reference) === "crm/savedViews:create" ? createSavedView : mutation,
    usePaginatedQuery: useMockPaginatedQuery,
    useQuery: (reference, args) =>
      args !== "skip" && getFunctionName(reference) === "crm/listSearch:getReadiness"
        ? READY.get(server.readiness)
        : undefined,
  }));
});

afterEach(() => jest.useRealTimers());
afterAll(() => {
  mock.restore();
  dom.window.close();
});

async function mountWorkspace(initialUrl = "/portal/travellers") {
  server.reset();
  savedViewInputs.length = 0;
  window.history.replaceState(null, "", initialUrl);
  const { createRoot } = await import("react-dom/client");
  const { PortalAccessProvider } = await import("@/components/portal/PortalAccessContext");
  const { PortalConfirmProvider } = await import("@/components/portal/PortalConfirmDialog");
  const { PortalFilterActionsProvider } = await import("@/components/portal/PortalFilterActions");
  const { PortalToastProvider } = await import("@/components/portal/PortalToast");
  const { usePortalWorkspaceState } = await import("@/components/portal/usePortalWorkspaceState");
  const { PortalWorkspaceHeader } = await import(
    "@/components/portal/workspace/PortalWorkspaceHeader"
  );
  const { TravellersView } = await import(
    "@/components/portal/workspace/operations/TravellersView"
  );
  const { PORTAL_PERMISSIONS: P } = await import("@/lib/portal/constants");
  const defaultAccess = {
    allowed: true,
    email: "asha@citius.test",
    permissions: [P.VIEW_TRAVELLERS, P.MANAGE_TRAVELLERS],
    roles: ["Operations"],
  };
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const current = {
    access: defaultAccess,
    model: null,
    params: window.location.search,
    view: "travellers",
  };
  const urlWrites = [];
  const nativeReplace = window.history.replaceState;
  // Next.js hands a replaced URL back through useSearchParams later; tests deliver it themselves.
  window.history.replaceState = function replaceState(state, title, url) {
    urlWrites.push(String(url));
    return nativeReplace.call(this, state, title, url);
  };
  const keepModel = (model) => {
    current.model = model;
  };
  function Workspace({ onModel }) {
    const model = usePortalWorkspaceState(current.view, new URLSearchParams(current.params));
    useEffect(() => onModel(model), [model, onModel]);
    const { header } = model.chrome;
    return (
      <PortalFilterActionsProvider
        clearAllFilters={header.clearAllFilters}
        pagination={model.route.pagination}
        rowsUpdating={header.rowsUpdating}
      >
        <PortalWorkspaceHeader workspace={header} />
        {current.view === "travellers" ? <TravellersView {...model.route.content.props} /> : null}
      </PortalFilterActionsProvider>
    );
  }
  const render = (patch = {}) => {
    Object.assign(current, patch);
    return act(async () =>
      root.render(
        <PortalAccessProvider access={current.access}>
          <PortalToastProvider>
            <PortalConfirmProvider>
              <Workspace onModel={keepModel} />
            </PortalConfirmProvider>
          </PortalToastProvider>
        </PortalAccessProvider>
      )
    );
  };
  await render();
  const input = () => container.querySelector('[aria-label="Search this page"]');
  const workspace = {
    /** Answer the newest list query, or the newest one for this text, and render its rows. */
    answer: (search) => {
      const { args, key } = server.listSearches.findLast(
        (asked) => search === undefined || asked.args.search === search
      );
      server.answered.set(key, answer(args));
      return render();
    },
    container,
    defaultAccess,
    /** The next page of the list on screen arrives. */
    deliver: () => {
      server.answered.get(server.listSearches.at(-1).key).deliver();
      return render();
    },
    input,
    key: (init) =>
      act(() => {
        input().dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, ...init }));
      }),
    model: () => current.model,
    /** Change the address bar the way a link, Back or Forward does. */
    navigate: (url) => {
      window.history.pushState(null, "", url);
      return render({ params: window.location.search });
    },
    render,
    rendersUrl: (params = window.location.search) => render({ params }),
    searches: () => server.listSearches.map(({ args }) => args.search ?? ""),
    text: () => container.textContent,
    type: (value) =>
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(
          input(),
          value
        );
        input().dispatchEvent(new InputEvent("input", { bubbles: true, data: value }));
      }),
    unmount: async () => {
      await act(async () => root.unmount());
      window.history.replaceState = nativeReplace;
      container.remove();
    },
    urlWrites,
    wait: (milliseconds = DELAY) => act(() => jest.advanceTimersByTime(milliseconds)),
  };
  await workspace.answer();
  jest.useFakeTimers();
  return workspace;
}

/** Runs one scenario and always leaves the page and the clock as they were. */
async function withWorkspace(run, initialUrl) {
  const workspace = await mountWorkspace(initialUrl);
  try {
    await run(workspace);
  } finally {
    jest.useRealTimers();
    await workspace.unmount();
  }
}

async function typeWord(workspace, word, pause = 60) {
  for (let length = 1; length <= word.length; length += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: Key presses happen one after another.
    await workspace.type(word.slice(0, length));
    await workspace.wait(pause);
  }
}

const checkboxes = (container) => [
  ...container.querySelectorAll('[role="checkbox"][aria-label^="Select "]'),
];
const isDisabled = (control) =>
  control.hasAttribute("disabled") ||
  control.hasAttribute("data-disabled") ||
  control.getAttribute("aria-disabled") === "true";

describe("Typing in the page search", () => {
  test("A six-letter word sends one list query and one URL update", () =>
    withWorkspace(async (workspace) => {
      await typeWord(workspace, "Kerala");
      expect(workspace.input().value).toBe("Kerala");
      await workspace.wait();
      expect({
        queries: workspace.searches().slice(1),
        urls: workspace.urlWrites,
      }).toEqual({ queries: ["Kerala"], urls: ["/portal/travellers?q=Kerala"] });
      await workspace.wait(5000);
      expect(workspace.urlWrites).toHaveLength(1);
    }));

  test("Typed text shows at once and is searched only after the pause", () =>
    withWorkspace(async (workspace) => {
      await workspace.type("Ker");
      expect(workspace.input().value).toBe("Ker");
      await workspace.wait(DELAY - 1);
      expect(workspace.searches()).toEqual([""]);
      await workspace.wait(1);
      expect(workspace.searches()).toEqual(["", "Ker"]);
    }));

  test("A whole word is searched sooner than its first letters", () =>
    withWorkspace(async (workspace) => {
      await workspace.type("Kera");
      await workspace.wait(WORD_DELAY - 1);
      expect(workspace.searches()).toEqual([""]);
      await workspace.wait(1);
      expect(workspace.searches()).toEqual(["", "Kera"]);
    }));

  test("A six-letter word typed at 120 ms a letter sends at most three searches", () =>
    withWorkspace(async (workspace) => {
      await typeWord(workspace, "Kerala", 120);
      await workspace.wait(1000);
      expect(workspace.searches().slice(1)).toEqual(["Kera", "Keral", "Kerala"]);
    }));

  test("An emptied box brings the whole list back at once", () =>
    withWorkspace(async (workspace) => {
      await workspace.type("Kerala");
      await workspace.wait();
      await workspace.answer();
      expect(workspace.text()).not.toContain("Asha Rao");
      await workspace.type("");
      expect(window.location.search).toBe("");
      expect(workspace.text()).toContain("Asha Rao");
    }));

  test("Enter and leaving the box search at once, and only once", () =>
    withWorkspace(async (workspace) => {
      await workspace.type("Asha");
      await workspace.key({ key: "Enter" });
      expect(workspace.searches()).toEqual(["", "Asha"]);
      await workspace.type("Bela");
      await act(() => {
        workspace.input().dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
      });
      expect(workspace.searches()).toEqual(["", "Asha", "Bela"]);
      await workspace.wait(1000);
      expect(workspace.urlWrites).toHaveLength(2);
    }));

  test("Nothing is searched while an IME composes, including on its Enter", () =>
    withWorkspace(async (workspace) => {
      const compose = (type) =>
        act(() => {
          workspace.input().dispatchEvent(new CompositionEvent(type, { bubbles: true }));
        });
      await compose("compositionstart");
      await workspace.type("केर");
      await workspace.wait(1000);
      await workspace.key({ isComposing: true, key: "Enter" });
      expect(workspace.searches()).toEqual([""]);
      await workspace.type("केरल");
      await compose("compositionend");
      await workspace.wait();
      expect(workspace.searches()).toEqual(["", "केरल"]);
    }));

  test("Focus stays in the box and a trailing space survives the URL coming back", () =>
    withWorkspace(async (workspace) => {
      workspace.input().focus();
      const box = workspace.input();
      await workspace.type("Asha ");
      await workspace.wait();
      await workspace.answer();
      await workspace.rendersUrl();
      expect(window.location.search).toBe("?q=Asha");
      expect(workspace.input().value).toBe("Asha ");
      expect(workspace.input()).toBe(box);
      expect(document.activeElement).toBe(box);
    }));

  test("Saving a view saves the text on screen", () =>
    withWorkspace(async (workspace) => {
      await workspace.type("Asha");
      await act(async () => workspace.model().chrome.savedViews.saveCurrentView("Asha only"));
      expect(savedViewInputs).toHaveLength(1);
      expect(savedViewInputs[0].filterState.search).toBe("Asha");
      expect(window.location.search).toBe("?q=Asha");
      await workspace.wait(1000);
      expect(workspace.searches()).toEqual(["", "Asha"]);
    }));

  test("Another filter takes the pending text with it", () =>
    withWorkspace(async (workspace) => {
      await workspace.type("Asha");
      await act(() =>
        workspace.model().chrome.header.setListFilterValue("callingStatus", "Called")
      );
      await workspace.wait(1000);
      expect(workspace.urlWrites).toEqual(["/portal/travellers?q=Asha&f_callingStatus=Called"]);
      expect(workspace.searches()).toEqual(["", "Asha"]);
    }));

  test("Leaving the page stops the pending search", async () => {
    const workspace = await mountWorkspace();
    await workspace.type("Asha");
    expect(jest.getTimerCount()).toBeGreaterThan(0);
    const { urlWrites } = workspace;
    await act(() => jest.advanceTimersByTime(WORD_DELAY - 1));
    await workspace.unmount();
    await act(() => jest.advanceTimersByTime(1000));
    expect(urlWrites).toEqual([]);
    expect(server.listSearches).toHaveLength(1);
  });
});

describe("What wins over pending text", () => {
  test("Clear filters, even when no search is committed yet", () =>
    withWorkspace(async (workspace) => {
      await workspace.type("Asha");
      await act(() => workspace.model().chrome.header.clearAllFilters());
      expect(workspace.input().value).toBe("");
      await workspace.wait(1000);
      expect(workspace.searches()).toEqual([""]);
      expect(window.location.search).toBe("");
    }));

  test("Applying a saved view", () =>
    withWorkspace(async (workspace) => {
      await workspace.type("Asha");
      await act(() =>
        workspace.model().chrome.savedViews.applySavedView({
          filterState: { search: "Bela" },
          id: "view-1",
          name: "Bela",
        })
      );
      await workspace.wait(1000);
      expect(workspace.input().value).toBe("Bela");
      expect(workspace.searches()).toEqual(["", "Bela"]);
    }));

  test("A link to another search", () =>
    withWorkspace(async (workspace) => {
      await workspace.type("Asha");
      await workspace.navigate("/portal/travellers?q=Bela");
      await workspace.wait(1000);
      expect(workspace.input().value).toBe("Bela");
      expect(window.location.search).toBe("?q=Bela");
      expect(workspace.searches()).toEqual(["", "Bela"]);
    }));

  test.each(["back", "forward"])("Browser %s between entries with the same filters", (direction) =>
    withWorkspace(async (workspace) => {
      window.history.pushState(null, "", "/portal/travellers?q=Bela#one");
      window.history.pushState(null, "", "/portal/travellers?q=Bela#two");
      await workspace.rendersUrl();
      const go = async (step) => {
        jest.useRealTimers();
        await act(
          () =>
            new Promise((resolve) => {
              window.addEventListener("popstate", resolve, { once: true });
              window.history[step]();
            })
        );
        jest.useFakeTimers();
      };
      if (direction === "forward") {
        await go("back");
      }
      await workspace.type("Asha");
      await go(direction);
      await workspace.rendersUrl();
      await workspace.wait(1000);
      expect(workspace.input().value).toBe("Bela");
      expect(window.location.search).toBe("?q=Bela");
    })
  );

  test("Changing view", () =>
    withWorkspace(async (workspace) => {
      await workspace.type("Asha");
      window.history.pushState(null, "", "/portal/queries?q=Booked");
      await workspace.render({ params: "?q=Booked", view: "queries" });
      await workspace.wait(1000);
      expect(workspace.input().value).toBe("Booked");
      expect(`${window.location.pathname}${window.location.search}`).toBe(
        "/portal/queries?q=Booked"
      );
      expect(workspace.searches()).toEqual([""]);
    }));

  test("Our own URL updates never replace newer text, in any order they return", () =>
    withWorkspace(async (workspace) => {
      await workspace.type("As");
      await workspace.wait();
      await workspace.type("Asha");
      await workspace.wait();
      await workspace.type("Asha R");
      await workspace.rendersUrl("?q=As");
      expect(workspace.input().value).toBe("Asha R");
      await workspace.rendersUrl("?q=Asha");
      expect(workspace.input().value).toBe("Asha R");
      await workspace.wait();
      expect(workspace.searches()).toEqual(["", "As", "Asha", "Asha R"]);
      expect(window.location.search).toBe("?q=Asha+R");
    }));

  test("Closing a dialog keeps text typed right after it", () =>
    withWorkspace(async (workspace) => {
      await act(() => workspace.model().modal.closeModal());
      expect(window.location.search).toBe("?q=As");
      await workspace.type("Asha");
      await workspace.rendersUrl();
      expect(workspace.input().value).toBe("Asha");
      await workspace.wait();
      expect(window.location.search).toBe("?q=Asha");
    }, "/portal/travellers?q=As&open=jobCard&id=jc-1"));
});

describe("Rows while a new search loads", () => {
  test("The previous rows stay, marked as updating, and cannot be selected", () =>
    withWorkspace(async (workspace) => {
      await act(() => checkboxes(workspace.container)[1].click());
      expect(workspace.text()).toContain("1 traveller selected");
      await workspace.type("Kerala");
      await workspace.wait();
      expect(workspace.text()).toContain("Asha Rao");
      expect(workspace.text()).toContain("3 records · updating");
      expect(workspace.model().chrome.header.rowsUpdating).toBe(true);
      expect(workspace.container.querySelectorAll('[aria-busy="true"]').length).toBeGreaterThan(0);
      const controls = [
        ...checkboxes(workspace.container),
        workspace.container.querySelector('[data-testid="portal-bulk-delete-hold"]'),
      ];
      expect(controls.length).toBeGreaterThan(2);
      expect(controls.map(isDisabled)).not.toContain(false);
      await workspace.answer();
      expect(workspace.text()).toContain("Kerala Nair");
      expect(workspace.text()).not.toContain("Asha Rao");
      expect(workspace.text()).toContain("1 record");
      expect(workspace.text()).not.toContain("updating");
      expect(checkboxes(workspace.container).map(isDisabled)).not.toContain(true);
    }));

  test("Typing on before the answer keeps the last loaded rows", () =>
    withWorkspace(async (workspace) => {
      await workspace.type("Be");
      await workspace.wait();
      await workspace.type("Bela");
      await workspace.wait();
      expect(workspace.text()).toContain("Asha Rao");
      await workspace.answer();
      expect(workspace.text()).toContain("Bela Kapoor");
      expect(workspace.text()).not.toContain("Asha Rao");
    }));

  test("An older answer never takes the place of a newer search", () =>
    withWorkspace(async (workspace) => {
      await workspace.type("Bela");
      await workspace.wait();
      await workspace.type("Kerala");
      await workspace.wait();
      await workspace.answer("Bela");
      expect(workspace.text()).toContain("Asha Rao");
      expect(workspace.text()).toContain("3 records · updating");
      await workspace.answer("Kerala");
      expect(workspace.text()).toContain("Kerala Nair");
      expect(workspace.text()).not.toContain("Bela Kapoor");
    }));

  test("A search with no matches ends in the no-results state", () =>
    withWorkspace(async (workspace) => {
      await workspace.type("Zanzibar");
      await workspace.wait();
      expect(workspace.text()).toContain("Asha Rao");
      await workspace.answer();
      expect(workspace.text()).not.toContain("Asha Rao");
      expect(workspace.text()).toContain("0 records");
      expect(workspace.text()).toContain("No matches");
      expect(workspace.model().chrome.header.rowsUpdating).toBe(false);
    }));

  test.each([
    ["viewer", { email: "bela@citius.test" }],
    ["role", { roles: ["Ticketing"] }],
    ["permissions", { permissions: ["view:travellers"] }],
    ["access", { permissions: [] }],
  ])("Rows are not kept when the %s changes", (_label, change) =>
    withWorkspace(async (workspace) => {
      await workspace.type("Kerala");
      await workspace.wait();
      expect(workspace.text()).toContain("Asha Rao");
      await workspace.render({ access: { ...workspace.defaultAccess, ...change } });
      expect(workspace.text()).not.toContain("Asha Rao");
      expect(workspace.model().chrome.header.rowsUpdating).toBe(false);
      await workspace.render({ access: workspace.defaultAccess });
      expect(workspace.text()).not.toContain("Asha Rao");
    })
  );
});

describe("Rows while a new filter loads", () => {
  const FILTERS = [
    ["list filter", (header) => header.setListFilterValue("callingStatus", "Pending")],
    ["Job Card", (header) => header.setJobCardFilterWithUrl("jc-1")],
    ["period", (header) => header.setDateRangeWithUrl({ from: "2026-01-01", to: "2026-01-31" })],
  ];
  const filterBy = (workspace, change = FILTERS[0][1]) =>
    act(() => change(workspace.model().chrome.header));

  test.each(FILTERS)("The previous rows stay whole while another %s loads", (_label, change) =>
    withWorkspace(async (workspace) => {
      await filterBy(workspace, change);
      expect(server.listSearches).toHaveLength(2);
      for (const { fullName } of TRAVELLERS) {
        expect(workspace.text()).toContain(fullName);
      }
      expect(workspace.text()).toContain("3 records · updating");
      expect(workspace.model().chrome.header.rowsUpdating).toBe(true);
      const boxes = checkboxes(workspace.container);
      expect(boxes.length).toBeGreaterThan(2);
      expect(boxes.map(isDisabled)).not.toContain(false);
    })
  );

  test("The new rows replace them, and an empty answer ends in the no-results state", () =>
    withWorkspace(async (workspace) => {
      await filterBy(workspace);
      await workspace.answer();
      expect(workspace.text()).toContain("Kerala Nair");
      expect(workspace.text()).not.toContain("Asha Rao");
      expect(workspace.model().chrome.header.rowsUpdating).toBe(false);
      await filterBy(workspace, (header) => header.setListFilterValue("callingStatus", "Refused"));
      expect(workspace.text()).toContain("Kerala Nair");
      await workspace.answer();
      expect(workspace.text()).not.toContain("Kerala Nair");
      expect(workspace.text()).toContain("0 records");
    }));

  test.each([
    ["viewer", { email: "bela@citius.test" }],
    ["role", { roles: ["Ticketing"] }],
    ["permissions", { permissions: ["view:travellers"] }],
    ["access", { permissions: [] }],
  ])("They go at once when the %s changes, and do not come back", (_label, change) =>
    withWorkspace(async (workspace) => {
      await filterBy(workspace);
      expect(workspace.text()).toContain("Asha Rao");
      await workspace.render({ access: { ...workspace.defaultAccess, ...change } });
      expect(workspace.text()).not.toContain("Asha Rao");
      expect(workspace.model().chrome.header.rowsUpdating).toBe(false);
      await workspace.render({ access: workspace.defaultAccess });
      expect(workspace.text()).not.toContain("Asha Rao");
    })
  );

  test("They go at once when the view changes", () =>
    withWorkspace(async (workspace) => {
      await filterBy(workspace);
      expect(workspace.model().chrome.header.rowsUpdating).toBe(true);
      window.history.pushState(null, "", "/portal/passport");
      await workspace.render({ params: "", view: "passport" });
      expect(workspace.model().record.filteredPassportTravellers).toBeUndefined();
      expect(workspace.model().chrome.header.rowsUpdating).toBe(false);
    }, "/portal/travellers?f_callingStatus=Called"));
});

describe("The search-preparing notice", () => {
  const NOTICE = "Search is not ready yet";

  test("Waits for the server's answer, and the rows stay meanwhile", () =>
    withWorkspace(async (workspace) => {
      server.readiness = undefined;
      await workspace.type("Kerala");
      await workspace.wait();
      expect(workspace.text()).not.toContain(NOTICE);
      expect(workspace.text()).toContain("Asha Rao");
      expect(workspace.searches()).toEqual([""]);
      server.readiness = true;
      await workspace.render();
      expect(workspace.searches()).toEqual(["", "Kerala"]);
      expect(workspace.text()).not.toContain(NOTICE);
    }));

  test("Shows when the index is not ready, without old rows", () =>
    withWorkspace(async (workspace) => {
      server.readiness = false;
      await workspace.type("Kerala");
      await workspace.wait();
      expect(workspace.text()).toContain(NOTICE);
      expect(workspace.text()).not.toContain("Asha Rao");
      expect(workspace.searches()).toEqual([""]);
    }));
});

describe("The travellers of one Job Card", () => {
  const openTripList = (workspace, jobCardId, size) => {
    server.trips.set(jobCardId, size);
    return act(() => workspace.model().chrome.header.setJobCardFilterWithUrl(jobCardId));
  };
  const tripOnScreen = () => server.answered.get(server.listSearches.at(-1).key);
  const deliverAll = async (workspace) => {
    while (tripOnScreen().asked > 0) {
      // biome-ignore lint/performance/noAwaitInLoops: one page is asked for once the last is here.
      await workspace.deliver();
    }
  };
  const press = (workspace, name) =>
    act(() =>
      [...workspace.container.querySelectorAll("button")]
        .find((button) => (button.getAttribute("aria-label") ?? button.textContent.trim()) === name)
        .click()
    );

  test("608 people are all read without a press, and the count is never a false total", () =>
    withWorkspace(async (workspace) => {
      await openTripList(workspace, "jc-608", 608);
      await workspace.deliver();
      expect(workspace.text()).toContain("50 so far, still loading");
      expect(workspace.text()).toContain("1–25, still loading the rest");
      expect(workspace.text()).toContain("still loading the rest");
      expect(workspace.text()).not.toContain("of 50");
      await deliverAll(workspace);
      expect(tripOnScreen().loads).toEqual([100, 100, 100, 100, 100, 100]);
      expect(workspace.text()).toContain("608 records");
      expect(workspace.text()).toContain("1–25 of 608");
      expect(workspace.text()).toContain("of 608 travellers");
      expect(workspace.text()).not.toContain("still loading");
      expect(workspace.text()).not.toContain("so far");
    }));

  test("Over 2,000 it stops, says that there are more, and loads them when asked", () =>
    withWorkspace(async (workspace) => {
      await openTripList(workspace, "jc-big", 2100);
      await deliverAll(workspace);
      expect(workspace.model().route.pagination.loadedCount).toBe(2000);
      expect(workspace.text()).toContain("First 2,000 loaded, there are more");
      expect(workspace.text()).toContain("1–25 of the first 2,000. There are more");
      await act(() => workspace.model().route.pagination.loadMore());
      await deliverAll(workspace);
      expect(workspace.model().route.pagination.loadedCount).toBe(2050);
      expect(workspace.text()).toContain("1–25 of the first 2,050. There are more");
    }));

  test("Another Job Card chosen while loading shows its own people only", () =>
    withWorkspace(async (workspace) => {
      await openTripList(workspace, "jc-one", 608);
      await workspace.deliver();
      await workspace.deliver();
      const first = tripOnScreen();
      await openTripList(workspace, "jc-two", 130);
      expect(workspace.model().chrome.header.rowsUpdating).toBe(true);
      expect(checkboxes(workspace.container).map(isDisabled)).not.toContain(false);
      // The first trip's page was on its way, and arrives after the choice.
      first.deliver();
      await workspace.deliver();
      await deliverAll(workspace);
      expect(workspace.text()).toContain("1–25 of 130");
      expect(workspace.text()).not.toContain("Guest jc-one");
      expect(first.loads).toHaveLength(2);
    }));

  test("A filter chosen while loading counts only whom it finds, all of them", () =>
    withWorkspace(async (workspace) => {
      await openTripList(workspace, "jc-608", 608);
      await workspace.deliver();
      await act(() =>
        workspace.model().chrome.header.setListFilterValue("callingStatus", "Pending")
      );
      await deliverAll(workspace);
      expect(workspace.text()).toContain("1–25 of 304");
    }));

  test("Ticking all takes the rows on the page, and stays with them while others load", () =>
    withWorkspace(async (workspace) => {
      await openTripList(workspace, "jc-608", 608);
      await workspace.deliver();
      await press(workspace, "Next page");
      expect(workspace.text()).toContain("26–50, still loading");
      await act(() =>
        workspace.container.querySelector('[aria-label="Select all visible rows"]').click()
      );
      expect(workspace.text()).toContain("25 travellers selected");
      await deliverAll(workspace);
      expect(workspace.text()).toContain("26–50 of 608");
      expect(workspace.text()).toContain("25 travellers selected");
    }));

  test("Exactly 2,000 people read 2,000, not that there are more", () =>
    withWorkspace(async (workspace) => {
      await openTripList(workspace, "jc-2000", 2000);
      await deliverAll(workspace);
      expect(workspace.text()).toContain("2,000 records");
      expect(workspace.text()).toContain("1–25 of 2,000");
      expect(workspace.text()).not.toContain("there are more");
    }));

  test("Whoever is ticked is ticked on the page or named beside Delete, whatever moved the rows", () =>
    withWorkspace(async (workspace) => {
      const tickPage = () =>
        act(() =>
          workspace.container.querySelector('[aria-label="Select all visible rows"]').click()
        );
      const onPage = () =>
        checkboxes(workspace.container)
          .filter((box) => box.dataset.rowId && box.getAttribute("aria-checked") === "true")
          .map((box) => box.getAttribute("aria-label").replace("Select ", ""));
      const named = () =>
        workspace.container
          .querySelector('[aria-label="Selected, not on this page"]')
          ?.textContent.split(": ")[1]
          .split(", ") ?? [];
      await openTripList(workspace, "jc-608", 608);
      await workspace.deliver();
      await press(workspace, "Traveller");
      await press(workspace, "Traveller");
      await tickPage();
      const ticked = onPage();
      expect(ticked).toHaveLength(25);
      expect(named()).toEqual([]);
      // The rows that arrive sort before the ticked ones and push them off the page.
      await deliverAll(workspace);
      expect(onPage()).toEqual([]);
      expect(named()).toEqual(ticked);
      expect(workspace.text()).toContain("25 travellers selected");
      await press(workspace, "Next page");
      await tickPage();
      expect(onPage()).toHaveLength(25);
      expect(named()).toEqual(ticked);
      await press(workspace, "Clear");
      expect(named()).toEqual([]);
      expect(workspace.text()).not.toContain("selected,");
    }));

  test("A sorted page stays the page it is while the rest arrives", () =>
    withWorkspace(async (workspace) => {
      await openTripList(workspace, "jc-608", 608);
      await workspace.deliver();
      await press(workspace, "Traveller");
      await press(workspace, "Traveller");
      await press(workspace, "Next page");
      await deliverAll(workspace);
      expect(workspace.text()).toContain("26–50 of 608");
    }));

  test("The whole traveller list, without a Job Card, still loads page by page", () =>
    withWorkspace(async (workspace) => {
      server.trips.set(undefined, 608);
      await act(() =>
        workspace.model().chrome.header.setListFilterValue("callingStatus", "Called")
      );
      await deliverAll(workspace);
      expect(tripOnScreen().loads).toEqual([]);
      expect(workspace.text()).toContain("1–25 of 50 found so far");
    }));
});
