// biome-ignore-all lint/performance/noJsxPropsBind: action menus use the required render-prop trigger API.
"use client";

import { MoreHorizontal } from "lucide-react";
import {
  cloneElement,
  isValidElement,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  useState,
} from "react";
import { PortalActionMenu } from "@/components/portal/PortalActionMenu";
import { usePortalRowLayout } from "@/lib/portal/portalCardLayout";

interface ActionElementProps {
  "aria-label"?: string;
  children?: ReactNode;
  className?: string;
  "data-apart"?: boolean;
  onClick?: (event: MouseEvent<HTMLElement>) => void;
  role?: string;
}

export type ActionElement = ReactElement<ActionElementProps>;
export type OptionalAction = ActionElement | false | null | undefined;

interface QueryRowActionsProps {
  label: string;
  overflowActions?: OptionalAction[];
  primaryAction?: OptionalAction;
}

function isActionElement(action: OptionalAction): action is ActionElement {
  return isValidElement<ActionElementProps>(action);
}

function withActionClass(action: OptionalAction, className: string): ReactElement | null {
  if (!isActionElement(action)) {
    return null;
  }
  return cloneElement(action, {
    className: `${action.props.className || ""} ${className}`.trim(),
  });
}

function isDangerAction(action: ActionElement): boolean {
  return String(action.props.className || "").includes("portal-danger-btn");
}

/**
 * A line and a gap above Delete, so a slip past the last ordinary action does not reach it. An action
 * marked `data-apart` starts a new group of a long menu the same way.
 */
const APART =
  "relative mt-2.5 before:absolute before:inset-x-1 before:-top-1.5 before:h-px before:bg-brand-border";

function menuItemClassName(action: ActionElement): string {
  const base =
    "flex min-h-10 w-auto items-center gap-2 whitespace-nowrap rounded-xl border-0 bg-transparent px-3 py-2 text-left font-medium text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-citius-blue/15";
  return isDangerAction(action)
    ? `${base} text-portal-danger hover:bg-portal-danger-soft`
    : `${base} text-brand-dark hover:bg-brand-light`;
}

function overflowActionItem(action: ActionElement, index: number) {
  const apart = index > 0 && (isDangerAction(action) || action.props["data-apart"]);
  return cloneElement(action, {
    className: `${menuItemClassName(action)} ${apart ? APART : ""}`,
    "data-apart": apart || undefined,
    role: "menuitem",
  });
}

function MobileQueryActions({
  label,
  actions,
  primaryAction,
}: {
  label: string;
  actions: ActionElement[];
  primaryAction?: ReactElement | null;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div
      className="flex min-w-0 flex-wrap items-center gap-2 md:hidden"
      data-slot="mobile-query-actions"
    >
      {primaryAction}
      {actions.length > 0 ? (
        <PortalActionMenu
          aria-label={`More actions for ${label}`}
          contentClassName="flex w-max flex-col gap-0.5 p-1.5"
          fitContent
          onOpenChange={setOpen}
          open={open}
          trigger={(props) => (
            <button
              {...props}
              aria-label={`More actions for ${label}`}
              className="portal-small-btn portal-row-action min-h-11 gap-1 px-3"
              type="button"
            >
              <MoreHorizontal aria-hidden="true" size={15} />
              <span>More</span>
            </button>
          )}
        >
          {actions.map(overflowActionItem)}
        </PortalActionMenu>
      ) : null}
    </div>
  );
}

function DesktopQueryActions({
  label,
  actions,
  primaryAction,
}: {
  label: string;
  actions: ActionElement[];
  primaryAction?: ReactElement | null;
}) {
  const [open, setOpen] = useState(false);
  return (
    // The menu keeps to the right edge, so it stays in one place whatever the word beside it.
    <div className="hidden grow md:flex md:items-center md:justify-between md:gap-2">
      {primaryAction ?? <span />}
      {actions.length > 0 ? (
        <PortalActionMenu
          aria-label={`More actions for ${label}`}
          contentClassName="flex w-max flex-col gap-0.5 p-1.5"
          fitContent
          onOpenChange={setOpen}
          open={open}
          trigger={(props) => (
            <button
              {...props}
              aria-label={`More actions for ${label}`}
              className="portal-small-btn portal-row-action min-h-11 px-2 md:min-h-9"
              type="button"
            >
              <MoreHorizontal size={15} />
            </button>
          )}
        >
          {actions.map(overflowActionItem)}
        </PortalActionMenu>
      ) : null}
    </div>
  );
}

export function QueryRowActions({
  label,
  overflowActions = [],
  primaryAction,
}: QueryRowActionsProps) {
  const layout = usePortalRowLayout();
  const present = overflowActions.filter(isActionElement);
  const actions = [
    ...present.filter((action) => !isDangerAction(action)),
    ...present.filter(isDangerAction),
  ];
  const primary = withActionClass(
    primaryAction,
    "portal-row-action min-h-11 whitespace-nowrap md:min-h-9"
  );

  return (
    <div className="flex grow items-center gap-2">
      {layout === "cards" ? null : (
        <DesktopQueryActions actions={actions} label={label} primaryAction={primary} />
      )}
      {layout === "table" ? null : (
        <MobileQueryActions actions={actions} label={label} primaryAction={primary} />
      )}
    </div>
  );
}
