import { describe, expect, test } from "bun:test";
import { PASSENGER_EXPORT_KINDS } from "../../src/lib/portal/passengerExportContract";
import { ALL_ROLES, getRolePermissions, PERMISSIONS, type StaffRole } from "./lib/rolePolicy";
import {
  canAccessPassengerKinds,
  canManagePassengerKinds,
  canViewPassengerKinds,
  PASSENGER_KINDS,
  type PassengerKind,
  type PassengerKindCapability,
} from "./passengerKindPolicy";

const FULL_MANAGE_ROLES = [
  "Admin",
  "Directors",
  "Operations",
  "Operations Head",
  "Operations Cement",
  "Director Cement",
] as const;
const PASSENGER_MANAGE_ROLES = [...FULL_MANAGE_ROLES, "Ticketing", "Head of Ticketing"] as const;
const FULL_VIEW_ROLES = [...FULL_MANAGE_ROLES, "Tour Manager"] as const;
const PASSENGER_VIEW_ROLES = [...PASSENGER_MANAGE_ROLES, "Tour Manager"] as const;

const allowedRoles = {
  manage: {
    passenger: PASSENGER_MANAGE_ROLES,
    passport: FULL_MANAGE_ROLES,
    rooming: FULL_MANAGE_ROLES,
    traveller: FULL_MANAGE_ROLES,
    visa: FULL_MANAGE_ROLES,
  },
  view: {
    passenger: PASSENGER_VIEW_ROLES,
    passport: FULL_VIEW_ROLES,
    rooming: FULL_MANAGE_ROLES,
    traveller: FULL_VIEW_ROLES,
    visa: FULL_VIEW_ROLES,
  },
} satisfies Record<PassengerKindCapability, Record<PassengerKind, readonly string[]>>;

const surfaces = [
  { capability: "manage", name: "preview" },
  { capability: "manage", name: "commit" },
  { capability: "manage", name: "import-list" },
  { capability: "view", name: "export-start" },
  { capability: "view", name: "export-download" },
  { capability: "view", name: "export-list" },
] as const;

describe("Passenger-family kind permissions", () => {
  test("Preserves the role and kind matrix at every import/export boundary", () => {
    for (const surface of surfaces) {
      for (const role of ALL_ROLES) {
        const access = { permissions: getRolePermissions([role]) };
        for (const kind of PASSENGER_KINDS) {
          expect(
            canAccessPassengerKinds(access, [kind], surface.capability),
            `${surface.name}: ${role} -> ${kind}`
          ).toBe(allowedRoles[surface.capability][kind].includes(role));
        }
      }
    }
  });

  test("Requires every selected kind and fails closed for unknown or empty sets", () => {
    const ticketing = { permissions: getRolePermissions(["Ticketing"]) };
    const operations = { permissions: getRolePermissions(["Operations"]) };

    expect(canAccessPassengerKinds(ticketing, ["passenger"], "manage")).toBe(true);
    expect(canAccessPassengerKinds(ticketing, ["passenger", "rooming"], "manage")).toBe(false);
    expect(canAccessPassengerKinds(operations, PASSENGER_KINDS, "manage")).toBe(true);
    expect(canAccessPassengerKinds(operations, ["passenger", "unknown"], "manage")).toBe(false);
    expect(canAccessPassengerKinds(operations, [], "view")).toBe(false);
  });

  test("Exports insurance and exceptions to the office passport roles, and imports neither", () => {
    const access = (roles: StaffRole[]) => ({ permissions: getRolePermissions(roles), roles });
    const everyone = access([...ALL_ROLES]);
    // Nothing the importer knows is lost from the exports.
    expect(PASSENGER_EXPORT_KINDS).toEqual(expect.arrayContaining([...PASSENGER_KINDS]));
    for (const [kind, sameAs] of [
      ["insurance", "traveller"],
      ["exceptions", "passport"],
    ] as const) {
      expect(canManagePassengerKinds(everyone, [kind])).toBe(false);
      expect(canManagePassengerKinds(everyone, ["passport", kind])).toBe(false);
      for (const role of ALL_ROLES) {
        expect(canViewPassengerKinds(access([role]), [kind]), `${role} -> ${kind}`).toBe(
          canViewPassengerKinds(access([role]), [sameAs])
        );
      }
      expect(canViewPassengerKinds(access(["Operations"]), [kind])).toBe(true);
      expect(canViewPassengerKinds(access(["Ticketing"]), [kind])).toBe(false);
      expect(canViewPassengerKinds(access(["Tour Manager"]), [kind])).toBe(false);
      expect(canViewPassengerKinds(access(["Tour Manager", "Ticketing"]), [kind])).toBe(false);
      expect(canViewPassengerKinds(access(["Tour Manager", "Operations"]), [kind])).toBe(true);
    }
    // No role holds one without the other, so the pair is checked on bare permissions.
    const visaOnly = { permissions: [PERMISSIONS.VIEW_VISA] };
    const travellersOnly = { permissions: [PERMISSIONS.VIEW_TRAVELLERS] };
    const ticketingOnly = { permissions: [PERMISSIONS.VIEW_TICKETING] };
    expect(canViewPassengerKinds(visaOnly, ["exceptions"])).toBe(true);
    expect(canViewPassengerKinds(visaOnly, ["insurance"])).toBe(false);
    for (const kind of ["insurance", "exceptions"]) {
      expect(canViewPassengerKinds(travellersOnly, [kind])).toBe(false);
      expect(canViewPassengerKinds(ticketingOnly, [kind])).toBe(false);
    }
  });
});
