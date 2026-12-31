import { canAccessPassengerKinds, PASSENGER_KINDS } from "./passengerKindPolicy";

/**
 * The kinds of work that can get stuck, and who sees each: the people who may already start, read or
 * retry that work. One rule for the server and the browser.
 */
export const RECOVERY_KINDS = [
  "imports",
  "exports",
  "job_card_clean_up",
  "email",
  "reminders",
  "passport_clean_up",
] as const;
export type RecoveryKind = (typeof RECOVERY_KINDS)[number];

export interface RecoveryAccess {
  allowed?: boolean;
  externalTourManager?: boolean;
  permissions?: readonly string[];
  roles?: readonly string[];
}

const DIRECTOR_ROLES = ["Admin", "Director Cement", "Directors"];
/** As for exports (`PASSENGER_EXPORT_KINDS`): the two that no sheet can bring back in. */
const EXPORT_ONLY_KINDS = ["exceptions", "insurance"];

const RULES = {
  email: ({ permissions }) => permissions.has("view:emailDeliveryStatus"),
  exports: ({ access }) =>
    [...PASSENGER_KINDS, ...EXPORT_ONLY_KINDS].some((kind) =>
      canAccessPassengerKinds(access, [kind], "view")
    ),
  imports: ({ access }) =>
    PASSENGER_KINDS.some((kind) => canAccessPassengerKinds(access, [kind], "manage")),
  job_card_clean_up: ({ permissions }) => permissions.has("manage:jobCards"),
  // The scans' temporary files are in the CRM's Google Drive, which only an Admin connects.
  passport_clean_up: ({ roles }) => roles.has("Admin"),
  reminders: ({ permissions, roles }) =>
    permissions.has("manage:staff") || DIRECTOR_ROLES.some((role) => roles.has(role)),
} satisfies Record<
  RecoveryKind,
  (who: {
    access: RecoveryAccess;
    permissions: ReadonlySet<string>;
    roles: ReadonlySet<string>;
  }) => boolean
>;

export function recoveryKindsFor(access: RecoveryAccess | null | undefined): RecoveryKind[] {
  if (!access?.allowed || access.externalTourManager) {
    return [];
  }
  const who = {
    access,
    permissions: new Set(access.permissions),
    roles: new Set(access.roles),
  };
  return RECOVERY_KINDS.filter((kind) => RULES[kind](who));
}
