import { expect, test } from "vitest";
import { ALL_ROLES } from "../crm/lib/rolePolicy";
import { freshInputs, type Inputs, NOT_REACHED } from "./calls.fixture";
import { type Company, CUSTOMER, openCompany } from "./company.fixture";
import { ask, type BackendFunction, everyFunction, takesInputs } from "./everyFunction.fixture";
import { changesOf, plain, readEverything } from "./ledger.fixture";
import { restartCodes, setMoment } from "./moment.fixture";

/**
 * 00:30 and 11:30 on 1 April in India, when a financial year starts. At the first, the server's own
 * clock still says 31 March.
 */
const TODAY = "2027-04-01";
const AFTER_MIDNIGHT = Date.parse("2027-03-31T19:00:00Z");
const LATE_MORNING = Date.parse("2027-04-01T06:00:00Z");
const TIME = /20\d{2}-\d{2}-\d{2}T[0-9:.]+Z/g;

/** Reported to the owner on 31 December 2026. Take a line out when it is fixed. */
const KNOWN = [
  // "Run nudges now" leaves out invoices that were due yesterday and trips fourteen days away.
  "crm/workflowNudges:runNudgesNow",
];

/** The totals and search texts follow by themselves, and this test does not look at them. */
const FOLLOWS =
  /^crm\/(?:metricAggregates|listSearch|queryCommercialProjection|proposalLinkProjection)/;
const LONG_AGO = Date.parse("2026-10-01T06:00:00Z");

/** Records on the edge of today: due yesterday, away today, leaving in exactly fourteen days. */
const fileEdges = ({ ids, staff, t }: Company) =>
  t.run(async ({ db }) => {
    const invoice = db.normalizeId("invoices", ids.invoiceId);
    const job = db.normalizeId("jobCards", ids.jobCardId);
    if (!(invoice && job)) {
      throw new Error("The made-up company has no invoice or Job Card");
    }
    await db.patch("invoices", invoice, { dueDate: "2027-03-31" });
    await db.patch("jobCards", job, { travelEndDate: "2027-04-19", travelStartDate: "2027-04-15" });
    await db.insert("staffLeaveRecords", {
      createdAt: LONG_AGO,
      createdBy: "made-up",
      endDate: TODAY,
      leaveType: "Casual",
      reason: "Family",
      staffId: staff.Contracting,
      startDate: TODAY,
      status: "Approved",
      updatedAt: LONG_AGO,
    });
  });

/** What each function answers and changes when it is called at this moment. */
async function dayAt(time: number, company: Company, functions: BackendFunction[]) {
  setMoment(time);
  const everything = { ...(await readEverything(company)), leftOut: FOLLOWS };
  const day: Inputs = { at: time, referenceDate: TODAY, referenceNow: time, today: TODAY };
  const found = new Map<string, string>();
  for (const called of functions) {
    for (const who of called.isPublic ? ["Admin", CUSTOMER, ...ALL_ROLES] : [null]) {
      restartCodes();
      try {
        const args = await freshInputs(company, called);
        for (const name of Object.keys(day).filter((each) => each in args)) {
          args[name] = day[name];
        }
        const lines =
          called.kind === "query"
            ? [
                JSON.stringify(
                  plain(
                    await ask(company.as(who ?? "Admin").query, called.id, args),
                    everything.labels
                  )
                ),
              ]
            : await changesOf(company, who, { args, called }, everything);
        found.set(called.id, lines.join("\n").replace(TIME, "<time>"));
        break;
      } catch {
        // Not for this person: the access record says so.
      }
    }
  }
  return found;
}

test("every function means the day in India, also between midnight and half past five", async () => {
  const company = await openCompany();
  await fileEdges(company);
  const functions = (await everyFunction()).filter(
    (called) =>
      called.kind !== "action" &&
      !(NOT_REACHED.has(called.id) || called.id.startsWith("crm/e2e")) &&
      (called.isPublic || (called.kind === "mutation" && !takesInputs(called)))
  );
  const days: Awaited<ReturnType<typeof dayAt>>[] = [];
  for (const time of [AFTER_MIDNIGHT, LATE_MORNING]) {
    days.push(await dayAt(time, company, functions));
  }
  const [early, late] = days;
  const differ = [...late].filter(([id, text]) => early.get(id) !== text).map(([id]) => id);
  expect(
    differ,
    "These give another day at 00:30 than at 11:30 in India. Use workDateFor or the reader's referenceDate"
  ).toEqual(KNOWN);
  // The trip that leaves in exactly fourteen days is told, by the rule and by the check before sending.
  expect(late.get("crm/workflowNudges:runNudgesNow")).toContain("departs within 14 days");
  expect(late.size).toBeGreaterThan(300);
}, 120_000);
