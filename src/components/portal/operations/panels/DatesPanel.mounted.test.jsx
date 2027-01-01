import { afterEach, beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { until } from "../../portalTestWaits";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citius.test/portal/operations/trip/1",
});
const nothing = () => undefined;
const saved = [];
let container;
let parts;
let root;

mock.module("convex/react", () => ({
  useMutation: () => nothing,
  usePaginatedQuery: () => ({ loadMore: nothing, results: [], status: "Exhausted" }),
  useQuery: nothing,
}));
mock.module("@/components/portal/useDueSoonMutation", () => ({
  useDueSoonMutation: () => (args) => {
    saved.push(args);
    return Promise.resolve(null);
  },
}));

beforeAll(async () => {
  for (const name of Object.getOwnPropertyNames(dom.window)) {
    if (!(name in globalThis) || ["Event", "MouseEvent", "localStorage"].includes(name)) {
      Object.defineProperty(globalThis, name, {
        configurable: true,
        value: dom.window[name],
        writable: true,
      });
    }
  }
  dom.window.matchMedia = () => ({
    addEventListener: nothing,
    matches: false,
    removeEventListener: nothing,
  });
  dom.window.HTMLElement.prototype.scrollIntoView = nothing;
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const loaded = await Promise.all([
    import("react-dom/client"),
    import("../../PortalConfirmDialog"),
    import("../../PortalToast"),
    import("../operationsContext"),
    import("./DatesPanel"),
    import("./GroupPanel"),
  ]);
  parts = Object.assign({}, ...loaded);
});
beforeEach(() => {
  saved.length = 0;
  container = document.body.appendChild(document.createElement("div"));
  root = parts.createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const show = (panel) =>
  act(async () =>
    root.render(
      <parts.PortalToastProvider>
        <parts.PortalConfirmProvider>
          <parts.OperationsContext value={{ finish: nothing, today: "2027-01-04", trips: [] }}>
            {panel}
          </parts.OperationsContext>
        </parts.PortalConfirmProvider>
      </parts.PortalToastProvider>
    )
  );
const open = (startDate, endDate, canSetDates = true) =>
  show(
    <parts.DatesPanel
      id=""
      trip={{ canSetDates, endDate, jobCardId: "jobCards_1", jobCode: "JC-1", startDate }}
    />
  );
const field = (key) => container.querySelector(`input[data-field-key="${key}"]`);
const type = (key, text) =>
  act(() => {
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    setValue.call(field(key), text);
    field(key).dispatchEvent(new Event("input", { bubbles: true }));
  });
const question = () => document.querySelector('[role="alertdialog"]');
const press = (words) =>
  act(async () =>
    [...document.querySelectorAll("button")].find((one) => one.textContent.trim() === words).click()
  );
const setDates = async (start, end) => {
  await type("travelStartDate", start);
  await type("travelEndDate", end);
  await press("Save the dates");
};

test("An end that is over already is asked about, by its year, before it is saved", async () => {
  await open("2027-01-10", "2027-01-16");
  await setDates("13/01/2026", "20/01/2026");
  await until(question);
  expect(question().textContent).toContain(
    "This trip would have ended on 20 January 2026. Are the dates right?"
  );
  expect(saved).toEqual([]);
  await press("No, change them");
  await until(() => !question());
  expect(saved).toEqual([]);
  expect(field("travelEndDate").value).toBe("20/01/2026");
  await until(() => document.activeElement === field("travelEndDate"));
  expect(document.activeElement).toBe(field("travelEndDate"));

  await press("Save the dates");
  await until(question);
  await press("Yes, save them");
  await until(() => saved.length > 0);
  expect(saved).toMatchObject([{ travelEndDate: "2026-01-20", travelStartDate: "2026-01-13" }]);
});

test("A trip that would leave the lists for years is asked about, by its year", async () => {
  await open("2027-01-10", "2027-01-16");
  await setDates("10/03/2072", "15/03/2072");
  await until(question);
  expect(question().textContent).toContain("This trip leaves on 10 March 2072");
  expect(question().textContent).toContain("Is the year right?");
  await press("No, change them");
  await until(() => !question());
  expect(saved).toEqual([]);
  await until(() => document.activeElement === field("travelStartDate"));
  expect(document.activeElement).toBe(field("travelStartDate"));

  // The last day that the lists still show is no question: 350 days after 4 January 2027.
  await setDates("20/12/2027", "27/12/2027");
  await until(() => saved.length > 0);
  expect(question()).toBeNull();
  expect(saved).toMatchObject([{ travelStartDate: "2027-12-20" }]);
});

test("The first day that the lists do not show is asked about", async () => {
  await open("", "");
  await setDates("21/12/2027", "27/12/2027");
  await until(question);
  await press("Yes, save them");
  await until(() => saved.length > 0);
  expect(saved).toMatchObject([{ travelStartDate: "2027-12-21" }]);
});

test("The form of a group asks the same, and saves nothing on No", async () => {
  await show(
    <parts.GroupPanel
      id="new"
      trip={{
        destination: "Baku",
        endDate: "2027-01-16",
        jobCardId: "jobCards_1",
        jobCode: "JC-1",
        startDate: "2027-01-10",
      }}
    />
  );
  await type("confirmedPax", "12");
  await type("travelStartDate", "21/12/2027");
  await type("travelEndDate", "27/12/2027");
  await press("Save");
  await until(question);
  expect(question().textContent).toContain("This trip leaves on 21 December 2027");
  await press("No, change them");
  await until(() => !question());
  expect(saved).toEqual([]);
  await type("travelStartDate", "20/12/2027");
  await press("Save");
  await until(() => saved.length > 0);
  expect(saved).toMatchObject([{ confirmedPax: 12, travelStartDate: "2027-12-20" }]);
});

test("Dates to come, today, and an old end that stays are saved without a question", async () => {
  await open("2027-01-10", "2027-01-16");
  await setDates("01/01/2027", "04/01/2027");
  await until(() => saved.length > 0);
  expect(question()).toBeNull();
  expect(saved).toMatchObject([{ travelEndDate: "2027-01-04" }]);
});

test("A trip that is over can get another first day without being asked about its end", async () => {
  await open("2026-12-01", "2026-12-08");
  await type("travelStartDate", "02/12/2026");
  await press("Save the dates");
  await until(() => saved.length > 0);
  expect(question()).toBeNull();
  // The end stays as it was, so it is not sent.
  expect(saved).toEqual([
    {
      jobCardId: "jobCards_1",
      seen: { travelStartDate: "2026-12-01" },
      travelStartDate: "2026-12-02",
    },
  ]);
});

test("Whoever may not set the dates gets no form", async () => {
  await open("2027-01-10", "2027-01-16", false);
  expect(container.querySelector("form")).toBeNull();
  expect(container.textContent).toContain("The trip's own Operations person");
});
