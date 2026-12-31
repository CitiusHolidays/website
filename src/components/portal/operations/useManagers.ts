import { api } from "@convex/_generated/api";
import { usePaginatedQuery, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useEffect } from "react";
import { usePortalServerAccess } from "@/components/portal/PortalAccessContext";
import { TEAM_PICKER_PERMISSIONS } from "@/lib/portal/constants";
import { useOperations } from "./operationsContext";

export type Assignment = FunctionReturnType<typeof api.crm.ops.listTourManagers>["page"][number];
export interface Manager {
  base: string;
  email: string;
  id: string;
  isActive: boolean;
  kind: "profile" | "staff";
  knows: string;
  name: string;
  phone: string;
}
const AT_ONCE = 100;

/** Every assignment, so it can be said who is away on which days. */
export function useAssignments() {
  const { loadMore, results, status } = usePaginatedQuery(
    api.crm.ops.listTourManagers,
    { status: "Assigned" },
    { initialNumItems: AT_ONCE }
  );
  useEffect(() => {
    if (status === "CanLoadMore") {
      loadMore(AT_ONCE);
    }
  }, [loadMore, status]);
  return status === "Exhausted" ? results : undefined;
}

/** Staff with the Tour Manager role and outside people, in one list. */
export function useManagers(): readonly Manager[] | undefined {
  const { reader } = useOperations();
  const access = usePortalServerAccess();
  const mayPick = TEAM_PICKER_PERMISSIONS.some((permission) =>
    access?.permissions?.includes(permission)
  );
  const team = useQuery(api.crm.staff.listTeamOptions, mayPick ? {} : "skip");
  const profiles = usePaginatedQuery(
    api.crm.externalTourManagerProfiles.list,
    { includeInactive: reader.canChooseTourManager },
    { initialNumItems: AT_ONCE }
  );
  const { loadMore, status } = profiles;
  useEffect(() => {
    if (status === "CanLoadMore") {
      loadMore(AT_ONCE);
    }
  }, [loadMore, status]);
  if ((mayPick && !team) || status !== "Exhausted") {
    return;
  }
  const staff = (team ?? [])
    .filter(({ roles }) => roles.includes("Tour Manager"))
    .map(
      ({ email, id, location, mobile, name }): Manager => ({
        base: location,
        email,
        id,
        isActive: true,
        kind: "staff",
        knows: "",
        name,
        phone: mobile,
      })
    );
  const outside = profiles.results.map(
    ({ active, destinations, email, id, name, phone }): Manager => ({
      base: "",
      email: email ?? "",
      id,
      isActive: active,
      kind: "profile",
      knows: destinations.join(", "),
      name,
      phone: phone ?? "",
    })
  );
  return [...staff, ...outside].sort((left, right) => left.name.localeCompare(right.name));
}

export const isAssignedTo = (assignment: Assignment, manager: Manager) =>
  manager.kind === "staff"
    ? assignment.staffId === manager.id
    : assignment.externalProfileId === manager.id;
