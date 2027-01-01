import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";

/** The page of a new trip, for somebody from Operations whom the server may refuse its passports. */
const TRIP = {
  bookedPax: 2,
  clientName: "Lotus Retail",
  counting: false,
  daysToGo: 40,
  destination: "Baku",
  endDate: "2027-02-18",
  jobCardId: "jobCards_1",
  jobCode: "JC-1",
  operationsOwnerName: "Priya Shah",
  passportsRunningOut: [],
  startDate: "2027-02-12",
  steps: [],
  travelBatchId: null,
  travellers: 0,
};
const PASSPORTS = {
  daysLate: null,
  done: 0,
  dueDate: null,
  needs: [],
  step: "passports",
  total: 2,
};
const nothing = () => undefined;
let asked = [];
let group = TRIP;
mock.module("convex/react", () => ({
  useAction: () => nothing,
  useConvex: () => ({}),
  useMutation: () => nothing,
  usePaginatedQuery: () => ({ loadMore: nothing, results: [], status: "Exhausted" }),
  useQuery: (query) => {
    const name = getFunctionName(query);
    asked.push(name);
    return name === "crm/tripSteps:getTrip" ? [group] : undefined;
  },
}));
beforeEach(() => {
  asked = [];
});
afterEach(() => {
  group = TRIP;
});

async function shown(answers, passportsOff = "") {
  group = { ...TRIP, ...answers };
  const [{ OperationsContext }, { TripPage }, { PortalAccessProvider }, toast, confirm] =
    await Promise.all([
      import("./operationsContext"),
      import("./TripPage"),
      import("@/components/portal/PortalAccessContext"),
      import("@/components/portal/PortalToast"),
      import("@/components/portal/PortalConfirmDialog"),
    ]);
  const reader = {
    canEdit: true,
    canTakePassports: passportsOff === "",
    readsPassports: true,
    seesRooming: true,
  };
  const drops = { lost: () => [], of: nothing };
  return renderToStaticMarkup(
    <PortalAccessProvider access={{ allowed: true, permissions: [], roles: [], staffId: "s" }}>
      <toast.PortalToastProvider>
        <confirm.PortalConfirmProvider>
          <OperationsContext
            value={{ drops, open: nothing, passportsOff, reader, today: "2027-01-04", trips: [] }}
          >
            <TripPage jobCardId="jobCards_1" />
          </OperationsContext>
        </confirm.PortalConfirmProvider>
      </toast.PortalToastProvider>
    </PortalAccessProvider>
  );
}
const PROGRESS = "crm/tripPassports:getProgress";
const OFF = "Automatic reading of passports is switched off.";

test.each(["", OFF])(
  "Who is refused the passports sees no drop and asks nothing of them: '%s'",
  async (off) => {
    const page = await shown({ canAddPassports: false, canReadPassports: false }, off);
    expect(page).toContain("Lotus Retail");
    expect(page).not.toContain("Drop all the passports here");
    expect(page).not.toContain("Add passports");
    expect(asked).not.toContain(PROGRESS);
    expect(page).toContain("Add a person");
    expect(page.includes("Priya Shah adds the passports of this trip.")).toBe(off === "");
  }
);

test.each([
  ["a server that takes them", { canAddPassports: true, canReadPassports: true }],
  ["an older server, which says nothing", {}],
])("Everybody else starts at the drop, with %s", async (_name, answers) => {
  const page = await shown({ ...answers, steps: [PASSPORTS] });
  expect(page).toContain("Drop all the passports here");
  expect(page).toContain("They are added when their passports are read.");
  expect(asked).toContain(PROGRESS);
});
