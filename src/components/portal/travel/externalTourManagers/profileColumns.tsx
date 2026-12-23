import { Badge } from "@/components/portal/workspace/portalWorkspaceListUi";
import type { PortalGridColumn } from "@/lib/portal/portalDataGrid";
import type { Profile } from "./profileTypes";

export const profileLabel = (row: Profile) => row.name;

function appAccessLabel({ appAccess }: Profile): string {
  if (appAccess.status !== "enabled") {
    return "Off";
  }
  return appAccess.onboarding === "ready" ? "On" : "On, setup pending";
}

/** App access is only for people who manage it. Active or not matters once both are listed. */
export function profileColumns({
  canManage,
  includeInactive,
}: {
  canManage: boolean;
  includeInactive: boolean;
}): PortalGridColumn<Profile>[] {
  const columns: PortalGridColumn<Profile>[] = [
    {
      cellClassName: "font-medium",
      id: "name",
      kind: "identity",
      label: "Name",
      maxWidth: 180,
      render: (row) => row.name,
      sortValue: (row) => row.name,
    },
    {
      hideable: true,
      id: "destinations",
      label: "Destinations",
      render: (row) =>
        row.destinations.join(" · ") || (
          <span className="block text-[length:var(--portal-meta-size)] text-brand-muted leading-[1.125rem]">
            Destinations not recorded
          </span>
        ),
      sortValue: (row) => row.destinations.join(" · "),
      width: 136,
    },
    {
      hideable: true,
      id: "experience",
      label: "Experience",
      render: (row) => (row.experienceYears === null ? null : `${row.experienceYears} years`),
      sortValue: (row) => row.experienceYears,
    },
    {
      defaultHidden: true,
      id: "email",
      label: "Email",
      maxWidth: 220,
      render: (row) => row.email || null,
      sortValue: (row) => row.email,
    },
    {
      defaultHidden: true,
      id: "phone",
      label: "Phone",
      render: (row) => row.phone || null,
      sortValue: (row) => row.phone,
    },
  ];
  if (canManage) {
    columns.push({
      hideable: true,
      id: "app-access",
      label: "App access",
      render: appAccessLabel,
      sortValue: appAccessLabel,
      width: 88,
    });
  }
  if (includeInactive) {
    columns.push({
      id: "status",
      kind: "status",
      label: "Status",
      render: (row) => (
        <Badge label={row.active ? "Active" : "Inactive"} tone={row.active ? "green" : "gray"} />
      ),
      sortValue: (row) => (row.active ? "Active" : "Inactive"),
    });
  }
  return columns;
}
