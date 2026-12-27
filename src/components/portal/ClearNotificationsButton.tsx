"use client";

import { api } from "@convex/_generated/api";
import { useMutation } from "convex/react";
import { useState } from "react";
import { usePortalToast } from "@/components/portal/PortalToast";
import { Button } from "@/components/ui/application-button";

/** Reads every notice this person has. They stay under All, and nobody else's inbox changes. */
export function ClearNotificationsButton({ onCleared }: { onCleared: () => void }) {
  const clearNotifications = useMutation(api.crm.activity.markAllNotificationsRead);
  const toast = usePortalToast();
  const [clearing, setClearing] = useState(false);
  const clear = async () => {
    if (clearing) {
      return;
    }
    setClearing(true);
    try {
      await clearNotifications({});
      onCleared();
    } catch {
      toast.error("Notifications could not be cleared. Try again.");
    }
    setClearing(false);
  };
  return (
    <Button
      aria-busy={clearing || undefined}
      aria-disabled={clearing || undefined}
      className="portal-small-btn"
      onClick={clear}
      type="button"
    >
      {clearing ? "Clearing…" : "Clear all"}
    </Button>
  );
}
