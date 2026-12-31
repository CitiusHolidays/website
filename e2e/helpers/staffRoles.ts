import {
  type E2eRoleProfileKey,
  e2eStaffEmail,
  loadE2eStaffProfiles,
} from "../fixtures/staffProfiles";

/** A staff profile as the seed writes it, with these roles on top of its own. */
export function profileWith(role: E2eRoleProfileKey, extraRoles: readonly string[]) {
  const profile = loadE2eStaffProfiles().find(({ key }) => key === role);
  if (!profile) {
    throw new Error(`The seeded profiles have no ${role}`);
  }
  const email = e2eStaffEmail(role);
  return {
    email,
    emailNormalized: email,
    key: role,
    name: profile.name,
    roles: [...profile.roles, ...extraRoles],
  };
}
