import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { getRolePermissions } from "@convex/crm/lib/rolePolicy";
import { getFunctionName } from "convex/server";
import { act } from "react";
import { installPortalDom, openDialog } from "./officeCheckIn/officeCheckInTestHarness";

const dom = installPortalDom("https://citius.test/portal/team?f_department=Sales");
const nothing = () => undefined;
const router = { replace: nothing };

const DIRECTORY_PAGE = 50;
const STAFF = Array.from({ length: 60 }, (_, index) => {
  const n = String(index + 1).padStart(2, "0");
  return {
    department: index % 2 ? "Sales" : "Operations",
    email: `${n}@citius.test`,
    id: `staff_${n}`,
    name: `Person ${n}`,
    roles: ["Operations"],
  };
});
const reads = new Set();

/** `listDirectory` as the server answers it: one page, and one department when asked for one. */
const directoryPage = ({ department }) =>
  STAFF.filter((member) => !department || member.department === department).slice(
    0,
    DIRECTORY_PAGE
  );

let createRoot;
let modules;

beforeAll(async () => {
  mock.module("next/navigation", () => ({
    usePathname: () => "/portal/team",
    useRouter: () => router,
  }));
  mock.module("convex/react", () => ({
    useAction: () => nothing,
    useConvex: () => ({ query: nothing }),
    useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
    useMutation: () => nothing,
    usePaginatedQuery: (reference, args) => {
      const isDirectory = getFunctionName(reference) === "crm/staff:listDirectory";
      return {
        loadMore: nothing,
        results: isDirectory && args !== "skip" ? directoryPage(args) : [],
        status: "Exhausted",
      };
    },
    useQueries: () => ({}),
    useQuery: (reference, args) => {
      const name = getFunctionName(reference);
      if (args !== "skip") {
        reads.add(name);
      }
      return args !== "skip" && name === "crm/staff:listTeamOptions" ? STAFF : undefined;
    },
  }));
  // A native select holds its options in the page while closed, so the test can read them all.
  mock.module("@/components/ui/application-select", () => ({
    Select: ({ id, options, value }) => (
      <select id={id} onChange={nothing} value={value ?? ""}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    ),
  }));
  const loaded = await Promise.all([
    import("react-dom/client"),
    import("motion/react"),
    import("../PortalAccessContext"),
    import("../PortalConfirmDialog"),
    import("../PortalToast"),
    import("../usePortalWorkspaceState"),
    import("./modals/PortalWorkspaceSpreadsheetModals"),
    import("./TravelBatchEntityModalBridge"),
  ]);
  [{ createRoot }] = loaded;
  modules = Object.assign({}, ...loaded.slice(1));
});
afterAll(() => {
  mock.restore();
  dom.window.close();
});

/** The workspace's own state and dialogs, for a person with this role on the Team page. */
async function openTeamPage(role) {
  const {
    domAnimation,
    LazyMotion,
    PortalAccessProvider,
    PortalConfirmProvider,
    PortalToastProvider,
    PortalWorkspaceSpreadsheetModals,
    usePortalWorkspaceState,
  } = modules;
  const page = {};
  function Workspace() {
    page.model = usePortalWorkspaceState("team", new URLSearchParams(window.location.search));
    return <PortalWorkspaceSpreadsheetModals workspace={page.model.modal} />;
  }
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  reads.clear();
  await act(async () =>
    root.render(
      <LazyMotion features={domAnimation}>
        <PortalAccessProvider
          access={{ allowed: true, permissions: getRolePermissions([role]), roles: [role] }}
        >
          <PortalToastProvider>
            <PortalConfirmProvider>
              <Workspace />
            </PortalConfirmProvider>
          </PortalToastProvider>
        </PortalAccessProvider>
      </LazyMotion>
    )
  );
  page.close = async () => {
    await act(async () => root.unmount());
    container.remove();
  };
  return page;
}

test("A dialog offers all 60 people, whatever the Team page's page size and department", async () => {
  const page = await openTeamPage("Directors");
  const listed = page.model.chrome.header.team;
  expect(listed).toHaveLength(30);
  expect(new Set(listed.map(({ department }) => department))).toEqual(new Set(["Sales"]));
  expect(reads.has("crm/staff:listTeamOptions")).toBe(false);

  await act(async () => page.model.chrome.palette.openModal("assignOperationsOwner"));
  const dialog = await openDialog();
  const offered = [...dialog.querySelectorAll("option")]
    .map((option) => option.textContent)
    .filter((label) => label.startsWith("Person"));
  expect(offered).toEqual(STAFF.map(({ name }) => name));
  expect(page.model.chrome.header.team).toEqual(listed);
  await page.close();
});

test("A person who may not list the team is not asked to, and reads no one", async () => {
  const page = await openTeamPage("Finance");
  await act(async () => page.model.chrome.palette.openModal("leave_create"));
  await openDialog();
  expect(reads.has("crm/staff:listTeamOptions")).toBe(false);
  await page.close();
});
