"use client";

import { ChevronsUpDown, ExternalLink, LogOut } from "lucide-react";
import Link from "next/link";
import { PortalAccountAvatar } from "@/components/portal/PortalAccountAvatar";
import { PortalActionMenu } from "@/components/portal/PortalActionMenu";
import { Button } from "@/components/ui/application-button";
import { portalSignOut } from "./portalSignOut";

export interface PortalAccount {
  /** The first role, and how many more. */
  compactRoleLabel: string;
  email?: string | null;
  image?: string | null;
  name: string;
  roleLabel: string;
}

const MENU_ITEM_CLASS =
  "flex min-h-11 w-full items-center gap-3 rounded-lg px-3 font-semibold text-brand-muted text-sm transition-colors hover:bg-brand-light hover:text-citius-blue";

/** Sits at the foot of the sidebar and opens upwards. The phone sheet lists the same things in place. */
export function PortalAccountMenu({
  account,
  onOpenChange,
  open,
  variant,
}: {
  account: PortalAccount;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  variant: "avatar" | "row";
}) {
  const { compactRoleLabel, email, image, name, roleLabel } = account;
  const closeMenu = () => onOpenChange(false);
  const renderTrigger = (props: React.ComponentProps<typeof Button>) => (
    <Button
      {...props}
      aria-label={`Open account menu for ${name}`}
      className={`portal-press flex min-h-12 items-center gap-3 rounded-lg text-left transition-colors hover:bg-brand-dark/5 ${
        variant === "avatar" ? "mx-auto w-12 justify-center" : "w-full px-2"
      }`}
      type="button"
    >
      <PortalAccountAvatar image={image} name={name} />
      {variant === "row" ? (
        <>
          <span className="min-w-0 flex-1">
            <span className="block truncate font-semibold text-brand-dark text-sm">{name}</span>
            <span className="block truncate text-brand-muted text-xs">{compactRoleLabel}</span>
          </span>
          <ChevronsUpDown aria-hidden="true" className="shrink-0 text-brand-muted" size={15} />
        </>
      ) : null}
    </Button>
  );
  return (
    <PortalActionMenu
      align="left"
      aria-label="Account"
      contentClassName="p-2"
      header={
        <div className="flex items-center gap-3">
          <PortalAccountAvatar image={image} name={name} />
          <div className="min-w-0">
            <div className="truncate font-semibold text-brand-dark text-sm">{name}</div>
            <div className="mt-0.5 truncate text-[length:var(--portal-label-size)] text-brand-muted">
              {email}
            </div>
            <div className="mt-0.5 text-[length:var(--portal-label-size)] text-brand-muted">
              {roleLabel}
            </div>
          </div>
        </div>
      }
      menuClassName="portal-shell-surface w-64"
      onOpenChange={onOpenChange}
      open={open}
      side="top"
      sideOffset={8}
      trigger={renderTrigger}
    >
      <Link
        className={MENU_ITEM_CLASS}
        href="/"
        onClick={closeMenu}
        prefetch={false}
        role="menuitem"
      >
        <ExternalLink aria-hidden="true" size={16} />
        <span>Back to site</span>
      </Link>
      <Button className={MENU_ITEM_CLASS} onClick={portalSignOut} role="menuitem" type="button">
        <LogOut aria-hidden="true" size={16} />
        <span>Sign out</span>
      </Button>
    </PortalActionMenu>
  );
}
