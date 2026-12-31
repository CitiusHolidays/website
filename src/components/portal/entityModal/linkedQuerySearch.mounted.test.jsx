import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { act, useEffect, useState } from "react";
import { createInitialModalForm } from "@/lib/portal/modalLifecycle";
import { INITIAL_FORM } from "@/lib/portal/workspaceContract";
import {
  installPortalDom,
  openDialog,
  typeInto,
} from "../workspace/officeCheckIn/officeCheckInTestHarness";

const dom = installPortalDom("https://citius.test/portal/proposals");
const nothing = () => undefined;
const always = () => true;
const query = (id, clientName) => ({
  clientName,
  destination: "Bali",
  id,
  paxCount: 12,
  queryCode: id.toUpperCase(),
  salesStatus: "Proposal in discussion",
});
const LOADED = [query("q-900", "Loaded Client")];
const OLD = query("q-001", "Vindhya Electricals");
const EMPTY = { continueCursor: "next", isDone: false, page: [] };

const asked = [];
let answer = () => Promise.resolve({ continueCursor: "", isDone: true, page: [OLD] });
let createRoot;
let EntityModal;
let PortalConfirmProvider;
let PortalToastProvider;

beforeAll(async () => {
  const convex = {
    query: (reference, args) => {
      asked.push([getFunctionName(reference), args]);
      return answer(args);
    },
  };
  mock.module("convex/react", () => ({
    useAction: () => nothing,
    useConvex: () => convex,
    useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
    useMutation: () => nothing,
    usePaginatedQuery: () => ({ loadMore: nothing, results: [], status: "Exhausted" }),
    useQueries: () => ({}),
    useQuery: nothing,
  }));
  [{ createRoot }, { EntityModal }, { PortalConfirmProvider }, { PortalToastProvider }] =
    await Promise.all([
      import("react-dom/client"),
      import("../EntityModal"),
      import("../PortalConfirmDialog"),
      import("../PortalToast"),
    ]);
});
afterAll(() => {
  mock.restore();
  dom.window.close();
});

const shown = { form: null };
function Dialog({ modal = "proposal", queries = LOADED, team = [] }) {
  const [current, setForm] = useState(() =>
    createInitialModalForm({ initial: {}, initialForm: INITIAL_FORM, queries, type: modal })
  );
  useEffect(() => {
    shown.form = current;
  }, [current]);
  return (
    <EntityModal
      access={{}}
      close={nothing}
      error=""
      form={current}
      has={always}
      isSaving={false}
      modal={modal}
      patchForm={(patch) => setForm((held) => ({ ...held, ...patch }))}
      queries={queries}
      submit={nothing}
      team={team}
      updateForm={(name, value) => setForm((held) => ({ ...held, [name]: value }))}
    />
  );
}

async function open(element) {
  asked.length = 0;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <PortalToastProvider>
        <PortalConfirmProvider>{element}</PortalConfirmProvider>
      </PortalToastProvider>
    )
  );
  await openDialog();
  return async () => {
    await act(async () => root.unmount());
    container.remove();
  };
}
const find = async (words) => {
  await act(async () =>
    typeInto(dom, document.querySelector('[aria-label="Find in Linked Queries"]'), words)
  );
  await act(async () => new Promise((resolve) => setTimeout(resolve, 400)));
};
const choice = (label) => document.querySelector(`[role="checkbox"][aria-label="${label}"]`);
const status = () =>
  [...document.querySelectorAll('[role="status"]')].map((node) => node.textContent).join(" ");

test("a query the page has not loaded is found on the server and links with its client", async () => {
  const close = await open(<Dialog />);
  expect(choice("Q-001 - Vindhya Electricals")).toBeNull();
  await find("vindhya");
  expect(asked).toEqual([
    ["crm/queries:listPage", { paginationOpts: { cursor: null, numItems: 50 }, search: "vindhya" }],
  ]);
  await act(async () => choice("Q-001 - Vindhya Electricals").click());
  expect(shown.form).toMatchObject({
    clientName: "Vindhya Electricals",
    queryId: "q-001",
    queryIds: ["q-001"],
  });
  // It stays named and ticked once the search is cleared.
  await find("");
  expect(choice("Q-001 - Vindhya Electricals").getAttribute("aria-checked")).toBe("true");
  await close();
});

test("reads on past queries this person may not see, but not without end", async () => {
  const before = answer;
  answer = () => Promise.resolve(EMPTY);
  const close = await open(<Dialog />);
  await find("vindhya");
  expect(asked).toHaveLength(5);
  expect(asked[1][1].paginationOpts.cursor).toBe("next");
  // It stopped before the last one, so it does not say that there is none.
  expect(status()).toContain("Not every match");
  answer = before;
  await close();
});

const decided = (id) => ({ ...query(id, "Vindhya Old"), salesStatus: "Order Confirmed" });
const page = (rows, isDone) =>
  Promise.resolve({ continueCursor: isDone ? "" : "next", isDone, page: rows });

test("decided queries take no place, so an open one behind them is found and stands first", async () => {
  const before = answer;
  const old = Array.from({ length: 12 }, (_, index) => decided(`q-1${10 + index}`));
  answer = ({ paginationOpts: { cursor } }) => (cursor ? page([OLD], true) : page(old, false));
  const close = await open(<Dialog queries={[]} />);
  await find("vindhya");
  expect(asked).toHaveLength(2);
  expect(document.querySelectorAll('[role="checkbox"]')[0].getAttribute("aria-label")).toBe(
    "Q-001 - Vindhya Electricals"
  );
  expect(status()).toContain("13 matches");
  answer = before;
  await close();
});

test("when it stops before the last match it says so", async () => {
  const before = answer;
  const some = Array.from({ length: 9 }, (_, index) => query(`q-2${10 + index}`, "Vindhya"));
  answer = () => page(some, false);
  const close = await open(<Dialog queries={[]} />);
  await find("vindhya");
  expect(asked).toHaveLength(1);
  expect(status()).toContain("Not every match");
  answer = before;
  await close();
});

test("a search that fails says so and leaves the form and its loaded queries", async () => {
  const before = answer;
  answer = () => Promise.reject(new Error("Server Error"));
  const close = await open(<Dialog />);
  await find("loaded");
  expect(status()).toContain("The search did not work");
  expect(choice("Q-900 - Loaded Client")).not.toBeNull();
  answer = before;
  await close();
});
