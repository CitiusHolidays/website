"use client";

import { m } from "motion/react";
import { AccountDeletionSection } from "./AccountDeletionSection";
import { ACCOUNT_CONTAINER_VARIANTS } from "./AccountUi";

export function AccountSettingsPanel({ onSignOut }) {
  return (
    <m.div
      animate="visible"
      className="account-card overflow-hidden rounded-sm"
      exit={{ opacity: 0, y: 10 }}
      initial="hidden"
      key="settings"
      variants={ACCOUNT_CONTAINER_VARIANTS}
    >
      <div className="border-gray-100 border-b p-8">
        <h2 className="account-display text-3xl text-[var(--account-ink)]">Account Settings</h2>
      </div>

      <AccountDeletionSection signOut={onSignOut} />
    </m.div>
  );
}
