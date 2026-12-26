import { PortalViewToggle } from "@/components/portal/PortalViewToggle";

const SCOPES = [
  { label: "Active queries", value: "active" },
  { label: "Lost queries", value: "lost" },
] as const;

type HistoryScope = (typeof SCOPES)[number]["value"];

export function QueryHistoryControls({
  scope,
  onScopeChange,
}: {
  scope: HistoryScope;
  onScopeChange?: (scope: HistoryScope) => void;
}) {
  return (
    <div className="space-y-3">
      {onScopeChange ? (
        <PortalViewToggle
          label="Query history"
          onChange={onScopeChange}
          options={SCOPES}
          value={scope}
        />
      ) : null}
      {scope === "lost" ? (
        <p className="text-[length:var(--portal-meta-size)] text-brand-muted">
          Order Lost queries are retained here with their history and files.
        </p>
      ) : null}
    </div>
  );
}
