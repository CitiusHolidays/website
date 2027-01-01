import { expect, test } from "bun:test";
import { fromPartial } from "@total-typescript/shoehorn";
import { PORTAL_PERMISSIONS as P, ROLE_PERMISSIONS } from "@/lib/portal/constants";
import {
  canAssignTourManagers,
  canViewPassportExpiryInWorkspace,
  canViewPassportScansInWorkspace,
  getPermissionsForRoles,
} from "@/lib/portal/permissions";
import { type Departure, tripSteps } from "@/lib/portal/tripNeeds";
import { EXTERNAL_TOUR_MANAGER_PERMISSIONS } from "../../../../convex/crm/lib/rolePolicy";
import { lookFacts, outsideManagerFacts, staffManagerFacts } from "./panels/readOnlyFacts";
import { allowedColumns, allowedFilters } from "./people/peopleState";
import { tripReaderOf } from "./tripReader";
import type { Person } from "./useTrip";

/**
 * Nobody reads more on a page of Operations than on the pages before it. Each column and each line is
 * named here with the right those pages asked for. A new one without a line here fails, and so does one
 * that shows to a role without its right.
 */
type Access = Parameters<typeof tripReaderOf>[0];
const accessOf = (roles: string[], permissions = getPermissionsForRoles(roles)) =>
  fromPartial<NonNullable<Access>>({
    allowed: true,
    externalTourManager: false,
    permissions,
    roles,
  });
/** The server gives their login fewer rights than the role of the same name has (`staffAccess.ts`). */
const OUTSIDE = {
  ...accessOf(["Tour Manager"], [...EXTERNAL_TOUR_MANAGER_PERMISSIONS]),
  externalTourManager: true,
};
const may = (access: Access, permission: string) =>
  access?.permissions?.includes(permission) === true;

/** The right that a page before Operations asked for. */
const RIGHTS = {
  anybody: () => true,
  expiry: canViewPassportExpiryInWorkspace,
  "expiry and no scans": (access: Access) =>
    canViewPassportExpiryInWorkspace(access) && !canViewPassportScansInWorkspace(access),
  payment: (access: Access) => may(access, P.MANAGE_TRAVELLERS),
  rooming: (access: Access) => may(access, P.VIEW_OPERATIONS) || may(access, P.MANAGE_TRAVELLERS),
  scans: canViewPassportScansInWorkspace,
  "tour manager choice": canAssignTourManagers,
  "tour managers": (access: Access) => may(access, P.VIEW_TOUR_MANAGERS),
  visas: (access: Access) => may(access, P.VIEW_VISA),
} satisfies Record<string, (access: Access) => boolean>;
type Right = keyof typeof RIGHTS;
const byLetter = (left: string, right: string) => left.localeCompare(right);

const COLUMNS = {
  call: "anybody",
  exp: "expiry",
  food: "anybody",
  group: "anybody",
  guest: "tour managers",
  hub: "anybody",
  kind: "anybody",
  mail: "anybody",
  note: "rooming",
  passport: "scans",
  pay: "payment",
  phone: "anybody",
  received: "expiry and no scans",
  room: "rooming",
  ticket: "anybody",
  trip: "anybody",
  visa: "anybody",
} satisfies Record<string, Right>;
const FILTERS = {
  call: "anybody",
  expiry: "expiry",
  food: "anybody",
  passport: "scans",
  room: "rooming",
  visa: "anybody",
  who: "anybody",
} satisfies Record<string, Right>;
const PERSON = {
  Email: "anybody",
  Food: "anybody",
  Guardian: "anybody",
  "Kind of room": "anybody",
  "Leaves from": "anybody",
  Phone: "anybody",
  Sex: "anybody",
  "Special requests": "rooming",
  Ticket: "anybody",
  Visa: "anybody",
  "Visa appointment": "visas",
  "Visa notes": "visas",
  "Welcome call": "anybody",
} satisfies Record<string, Right>;
const STAFF_MANAGER = {
  "Based in": "anybody",
  Email: "tour manager choice",
  Phone: "tour manager choice",
} satisfies Record<string, Right>;
const OUTSIDE_MANAGER = {
  Email: "anybody",
  Knows: "anybody",
  Phone: "anybody",
} satisfies Record<string, Right>;

const ACCESSES = [
  ...Object.keys(ROLE_PERMISSIONS).map((role) => [role, accessOf([role])] as const),
  ["Ticketing who also leads trips", accessOf(["Ticketing", "Tour Manager"])] as const,
  ["Outside tour manager", OUTSIDE] as const,
].filter(([, access]) => may(access, P.VIEW_TRAVELLERS));

const allowed = (rights: Readonly<Record<string, Right>>, access: Access) =>
  Object.entries(rights)
    .filter(([, right]) => RIGHTS[right](access))
    .map(([name]) => name)
    .sort(byLetter);
const labels = (facts: readonly (readonly [string, string])[]) =>
  facts.map(([label]) => label).sort(byLetter);

const CHILD = fromPartial<Person>({
  callingStatus: "Pending",
  guardianOf: [],
  guardianSheetReferences: [],
  guardians: [],
  isMinor: true,
  notRecordedFields: [],
  specialRequests: "Needs a ramp",
});
const VISA = fromPartial<NonNullable<Parameters<typeof lookFacts>[1]>>({
  appointmentDate: "2027-01-20",
  notes: "Bank letter to come",
});

test("The roles that open Operations are the ones this test knows", () => {
  expect(ACCESSES.map(([role]) => role).sort(byLetter)).toEqual([
    "Admin",
    "Director Cement",
    "Directors",
    "Head of Ticketing",
    "Operations",
    "Operations Cement",
    "Operations Head",
    "Outside tour manager",
    "Ticketing",
    "Ticketing who also leads trips",
    "Tour Manager",
  ]);
});

test.each(ACCESSES)(
  "%s: People has the columns and filters of their rights, and no other",
  (_role, access) => {
    const reader = tripReaderOf(access, true);
    const columns = allowedColumns(reader, false).map(({ id }) => id);
    expect(columns.sort(byLetter)).toEqual(allowed(COLUMNS, access));
    expect(
      allowedFilters(reader)
        .map(({ id }) => id)
        .sort(byLetter)
    ).toEqual(allowed(FILTERS, access));
  }
);

test.each(ACCESSES)(
  "%s: the lines of a person and of a tour manager follow their rights",
  (_role, access) => {
    const reader = tripReaderOf(access, true);
    // The panel asks the server for the visa only with the right to it.
    const visa = reader.seesVisas ? VISA : undefined;
    expect(labels(lookFacts(CHILD, visa, reader))).toEqual(allowed(PERSON, access));
    const contact = { base: "Pune", email: "a@citius.test", phone: "1" };
    expect(labels(staffManagerFacts(contact, reader))).toEqual(allowed(STAFF_MANAGER, access));
    expect(
      labels(outsideManagerFacts({ destinations: ["Baku"], email: "b@citius.test", phone: "2" }))
    ).toEqual(allowed(OUTSIDE_MANAGER, access));
  }
);

test.each(ACCESSES)(
  "%s: a trip says how its rooms stand only with the right to rooming",
  (_role, access) => {
    const trip = fromPartial<Departure>({
      confirmedPax: 2,
      daysToGo: 9,
      steps: [
        {
          daysLate: null,
          done: 0,
          dueDate: null,
          needs: [],
          step: "rooms",
          total: 2,
          underWay: [],
        },
      ],
      travellers: 2,
      withoutRoom: ["ASHA RAO"],
    });
    const kinds = tripSteps(trip, tripReaderOf(access, true)).map(({ kind }) => kind);
    expect(kinds.includes("rooms")).toBe(RIGHTS.rooming(access));
  }
);
