import type { Value } from "convex/values";
import { expect, test } from "vitest";
import { ALL_ROLES } from "../crm/lib/rolePolicy";
import { isRuntimeObject, isRuntimeString } from "../lib/runtimeValues";
import { freshInputs, type Inputs, usualInputs } from "./calls.fixture";
import { type Company, CUSTOMER, ORGANIZER, OUTSIDE_MANAGER, STRANGER } from "./company.fixture";
import { ask, type BackendFunction, everyFunction } from "./everyFunction.fixture";
import { changesOf } from "./ledger.fixture";
import { type CompanyAtWork, openCompanyAtWork } from "./operations.fixture";
import { fileTwins, mapText } from "./twins.fixture";

/**
 * Somebody who may change their own trip names a guest, a booking or a file of another one. The
 * server has to notice. So every public function that takes two records is called with one of them
 * swapped for its copy on another trip, and all it changes or shows must belong to the trip it names.
 */

/** What a call is about, if it names it. Everything else in the call has to belong to this. */
const ABOUT = ["jobCardId", "tripId", "entityId", "queryId", "proposalId"];

/** Two records that may come from two sides, each with why. */
const MAY_MIX = new Map([
  ["crm/ops:updateTourManager jobCardId", "It moves the allocation to another trip"],
  ["crm/proposals:create queryId", "One proposal can answer several queries"],
  ["crm/proposals:update queryId", "One proposal can answer several queries"],
  ["crm/proposals:update queryIds[]", "One proposal can answer several queries"],
  ["crm/travellers:listPage jobCardIds[]", "Staff choose the trips whose people they list"],
  [
    "customerConfirmedTrips:grantConfirmedTripEntitlement accountHolderProfileId",
    "Staff choose who may open the order",
  ],
  [
    "customerConfirmedTrips:grantConfirmedTripEntitlement queryId",
    "Staff choose who may open the order",
  ],
]);

/** Inputs that a call can do without, with the records they would name. */
const alsoGiven = (
  { atWork, ids, orders }: CompanyAtWork,
  flightGroupId: string | undefined
): Inputs => ({
  checkedIds: [ids.paymentLinkId],
  consent: { minorTravellerIds: [ids.childId], textVersion: "2026-11-07" },
  dropId: atWork.dropId,
  flightGroupId,
  guardianTravellerIds: [ids.travellerId],
  jobCardIds: [String(ids.jobCardId)],
  queryIds: [orders.priced.queryId],
  runId: atWork.rooms.eachRunId,
  sourceId: orders.ordered.queryId,
  travellerIds: [ids.travellerId],
});

/** Ids of nobody's trip: people of the office, offices, guides, pages and events. */
const NOT_OF_A_TRIP =
  /^(?:staff|office|guide|open|press|event|question|targetCheckIn|destinationGuide|legacyTrip|externalProfile|.+(?:Staff|Owner|Approver))Id$/;

/** Calls that need more than the usual inputs before a second record can be named. */
const differently = ({ ids, orders }: Company) =>
  new Map<string, Inputs>([
    ["crm/dayPlans:saveDraft travelBatchId", { draftId: undefined, expectedRevision: 0 }],
    ["crm/jobCards:createFromQuery proposalId", { proposalId: orders.waiting.proposalId }],
    ["crm/officeAnnouncements:send travellerIds", { expectedRecipientCount: 1 }],
    ["crm/ops:createTourManager travelBatchId", { jobCardId: ids.jobCardId }],
    ["crm/travellers:create guardianTravellerIds", { isMinor: true }],
    ["crm/travellers:update guardianTravellerIds", { isMinor: true, travellerId: ids.childId }],
    ["customerTripInviteEmails:send travellerIds", { expectedRecipientCount: 1 }],
  ]);

const refusal = <Caught>(caught: Caught) =>
  caught instanceof Error ? caught.message.split("\n")[0] : String(caught);

const ID_NAME = /Ids?$/;

interface Named {
  id: string;
  path: string;
}

/** Every record that the inputs name, and where. */
function recordsIn(
  value: Value | undefined,
  twins: ReadonlyMap<string, string>,
  path = ""
): Named[] {
  if (isRuntimeString(value)) {
    return twins.has(value) ? [{ id: value, path }] : [];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item) => recordsIn(item, twins, `${path}[]`));
  }
  return isRuntimeObject(value) && !(value instanceof ArrayBuffer)
    ? Object.entries(value).flatMap(([name, item]) =>
        recordsIn(item, twins, path ? `${path}.${name}` : name)
      )
    : [];
}

async function openTwoSides() {
  const company = await openCompanyAtWork();
  // A cover of one travel series: the company has one of the whole trip only.
  const flightGroupId = await company.t.run(async ({ db }) => {
    const cover = await db.query("tripPhotos").first();
    const travelBatchId = db.normalizeId("travelBatches", company.ids.travelBatchId);
    if (cover && travelBatchId) {
      const { _creationTime: _time, _id, ...fields } = cover;
      await db.insert("tripPhotos", { ...fields, publicId: "series-photo", travelBatchId });
    }
    return (await db.query("flightGroups").first())?._id;
  });
  const { everything, twins } = await fileTwins(company);
  for (const [own, theirs] of twins) {
    const label = everything.labels.get(own)?.slice(1);
    everything.labels.set(own, `<our ${label}`);
    everything.labels.set(theirs, `<their ${label}`);
  }
  return { company, everything, flightGroupId, twins };
}

type TwoSides = Awaited<ReturnType<typeof openTwoSides>>;

/** What a call changed or showed, as text in which each record says whose it is. */
async function outcomeOf(
  { company, everything }: TwoSides,
  called: BackendFunction,
  who: string,
  args: Inputs
) {
  try {
    if (called.kind === "mutation") {
      const lines = await changesOf(company, who, { args, called }, everything);
      const changes = lines.filter((line) => !line.startsWith("  answers"));
      return { refused: "", text: changes.join("\n") };
    }
    const answer = await ask(company.as(who)[called.kind], called.id, args);
    const text = JSON.stringify(mapText(answer, (id) => everything.labels.get(id) ?? id));
    return { refused: "", text };
  } catch (caught) {
    return { refused: refusal(caught), text: "" };
  }
}

const CALLERS = ["Admin", ...ALL_ROLES, CUSTOMER, ORGANIZER, STRANGER, OUTSIDE_MANAGER];
const FIRST_PART = /^[^.[]+/;

const withTwin = (args: Inputs, { id, path }: Named, twins: ReadonlyMap<string, string>) => {
  const [top] = FIRST_PART.exec(path) ?? [path];
  const swap = (text: string) => (text === id ? (twins.get(id) ?? text) : text);
  return { ...args, [top]: mapText(args[top] ?? null, swap) };
};

/** Each way to call a function: as usual, and once more for every record it can also be given. */
async function waysToCall(sides: TwoSides, called: BackendFunction) {
  const { company, flightGroupId, twins } = sides;
  const usual: Inputs = { ...usualInputs(company), ...alsoGiven(company, flightGroupId) };
  const required = await freshInputs(company, called);
  const inUse = recordsIn(required, twins);
  // With one record only there is nothing to compare it with.
  const ways: Way[] = inUse.length > 1 ? [{ args: required, swaps: inUse }] : [];
  const expected = called.args.type === "object" ? Object.keys(called.args.value) : [];
  const notGiven: string[] = [];
  for (const name of expected.filter((each) => !(each in required))) {
    const key = `${called.id} ${name}`;
    const args = { ...required, [name]: usual[name], ...differently(company).get(key) };
    const swaps = recordsIn(args[name], twins, name);
    if (swaps.length > 0) {
      ways.push({ args, swaps });
    } else if (ID_NAME.test(name) && !NOT_OF_A_TRIP.test(name)) {
      notGiven.push(key);
    }
  }
  return { notGiven, ways };
}

interface Way {
  args: Inputs;
  swaps: Named[];
}

/** One call as usual by the first who may, and then once with each of its records swapped. */
async function swapEach(sides: TwoSides, called: BackendFunction, { args, swaps }: Way) {
  const refusals: string[] = [];
  let by: string | undefined;
  for (const caller of CALLERS) {
    const { refused } = await outcomeOf(sides, called, caller, args);
    if (!refused) {
      by = caller;
      break;
    }
    refusals.push(refused);
  }
  const names = new Set(recordsIn(args, sides.twins).map(({ path }) => path));
  const about = ABOUT.find((name) => names.has(name));
  const mixed: string[] = [];
  const unproven: string[] = [];
  for (const swap of swaps) {
    const key = `${called.id} ${swap.path}`;
    const swapped = withTwin(args, swap, sides.twins);
    const { refused, text } = await outcomeOf(sides, called, by ?? "Admin", swapped);
    if (text.includes(swap.path === about ? "<our " : "<their ")) {
      mixed.push(key);
    }
    // Where the usual call is refused as well, the swap has to be refused before that.
    if (!by && refused === refusals[0]) {
      unproven.push(`${key}: ${[...new Set(refusals)].join(" | ")}`);
    }
  }
  return { mixed, unproven };
}

test("whatever a call changes or shows belongs to the trip, order or person it names", async () => {
  const sides = await openTwoSides();
  const mixed: string[] = [];
  const unproven: string[] = [];
  const notGiven: string[] = [];
  let tried = 0;
  for (const called of (await everyFunction()).filter(({ isPublic }) => isPublic)) {
    const found = await waysToCall(sides, called);
    notGiven.push(...found.notGiven);
    for (const way of found.ways) {
      const outcome = await swapEach(sides, called, way);
      mixed.push(...outcome.mixed);
      unproven.push(...outcome.unproven);
      tried += way.swaps.length;
    }
  }
  expect
    .soft(
      mixed.filter((key) => !MAY_MIX.has(key)),
      "These take a record of another trip, order or person. Compare it with the one the call names, as requireBatch in crm/dayPlans.ts does. If both sides may meet, say why in MAY_MIX"
    )
    .toEqual([]);
  const found = new Set(mixed);
  expect
    .soft(
      [...MAY_MIX.keys()].filter((key) => !found.has(key)),
      "Take these out of MAY_MIX"
    )
    .toEqual([]);
  expect
    .soft(unproven, "The usual call is refused too. Say in `differently` what else these need")
    .toEqual([]);
  expect
    .soft(
      notGiven,
      "Say in `alsoGiven` which record these name, or in NOT_OF_A_TRIP that it is of no trip"
    )
    .toEqual([]);
  expect(tried).toBeGreaterThan(60);
}, 120_000);
