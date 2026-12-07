"use client";

import { api } from "@convex/_generated/api";
import { useAction, useConvexAuth, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { Loader2 } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { usePortalConfirm } from "@/components/portal/PortalConfirmDialog";
import { usePortalToast } from "@/components/portal/PortalToast";
import { Button } from "@/components/ui/application-button";
import { formatDisplayDateTime } from "@/lib/formatDate";
import { formatConvexError } from "../workspace/portalWorkspaceListHelpers";
import { Badge, Panel } from "../workspace/portalWorkspaceListUi";

/**
 * Settings, Integrations: the CRM's one Google Drive connection (ADR 0021). An exact Admin
 * connects the dedicated CRM Google account, sees which account is connected, and disconnects
 * it. Tokens never reach the browser; Google sends the Admin back here with a plain outcome.
 */

// The callback's one-word outcome arrives in the URL; anything else shows nothing.
const CONNECTED_MESSAGE = "Google Drive is connected.";
const CALLBACK_FAILURES = new Map([
  ["denied", "The Google sign-in was cancelled, so nothing changed."],
  ["expired", "That connection request expired after ten minutes. Start again."],
  [
    "forbidden",
    "That connection request was not accepted. An Admin must start it again from this page.",
  ],
  ["google_error", "Google did not complete the connection. Try again."],
  [
    "missing_scopes",
    "Google did not grant Drive access. Connect again and allow every permission Google asks for.",
  ],
  ["not_configured", "Google Drive is not set up for this CRM yet."],
]);

const STATE_BADGES = {
  connected: { label: "Connected", tone: "green" },
  needs_reconnect: { label: "Needs reconnecting", tone: "orange" },
  not_configured: { label: "Not set up", tone: "gray" },
  not_connected: { label: "Not connected", tone: "gray" },
} as const;

function CallbackOutcome() {
  const outcome = useSearchParams().get("googleDrive") ?? "";
  if (outcome === "connected") {
    return (
      <p
        className="rounded-md border border-green-100 bg-green-50 p-3 text-green-700 text-sm"
        role="status"
      >
        {CONNECTED_MESSAGE}
      </p>
    );
  }
  const failure = CALLBACK_FAILURES.get(outcome);
  return failure ? (
    <p
      className="rounded-md border border-red-100 bg-red-50 p-3 text-red-600 text-sm"
      role="status"
    >
      {failure}
    </p>
  ) : null;
}

type ConnectionStatus = FunctionReturnType<
  typeof api.crm.googleDriveConnection.getConnectionStatus
>;

function ConnectionNotices({ state }: { state: ConnectionStatus["state"] }) {
  if (state === "not_configured") {
    return (
      <p className="text-brand-muted">
        Google Drive is not set up for this CRM yet. A developer adds the Google client ID and
        secret to the backend first (see the Google Drive runbook).
      </p>
    );
  }
  if (state === "needs_reconnect") {
    return (
      <p className="rounded-md border border-orange-100 bg-orange-50 p-3 text-orange-700">
        Google stopped accepting the saved sign-in. Connect again to resume passport name scans.
      </p>
    );
  }
  return null;
}

function ConnectionDetails({ status }: { status: ConnectionStatus }) {
  return (
    <dl className="grid gap-2 sm:grid-cols-[10rem_1fr]">
      <dt className="text-brand-muted">Account</dt>
      <dd className="font-medium text-brand-dark">{status.accountEmail}</dd>
      <dt className="text-brand-muted">Connected</dt>
      <dd className="text-brand-dark">
        {formatDisplayDateTime(status.connectedAt ?? null)}
        {status.connectedByName ? ` by ${status.connectedByName}` : ""}
      </dd>
      <dt className="text-brand-muted">Access</dt>
      <dd className="text-brand-dark">
        Reads files in folders shared with this account; creates and deletes its own temporary text
        copies.
      </dd>
    </dl>
  );
}

function ConnectionActions({ connected }: { connected: boolean }) {
  const startConnection = useAction(api.crm.googleDriveConnectionActions.startConnection);
  const disconnect = useAction(api.crm.googleDriveConnectionActions.disconnect);
  const toast = usePortalToast();
  const { confirm } = usePortalConfirm();
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState("");
  const connectLabel = connected ? "Connect a different account" : "Connect Google Drive";

  const handleConnect = async () => {
    setConnecting(true);
    setError("");
    try {
      const { authorizationUrl } = await startConnection({});
      window.location.assign(authorizationUrl);
    } catch (err) {
      setError(formatConvexError(err, "Unable to start the Google sign-in. Try again."));
      setConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    await confirm({
      confirmLabel: "Disconnect",
      danger: true,
      message:
        "Disconnect the CRM Google account? Passport name scans stop until an Admin connects again.",
      onConfirm: async () => {
        try {
          const { revoked } = await disconnect({});
          toast.success(
            revoked
              ? "Google Drive disconnected."
              : "Google Drive disconnected here. Google did not confirm the revoke; remove access from the Google account's security page."
          );
        } catch (err) {
          toast.error(formatConvexError(err, "Unable to disconnect Google Drive."));
        }
      },
      title: "Disconnect Google Drive",
    });
  };

  return (
    <>
      {error ? (
        <p className="rounded-md border border-red-100 bg-red-50 p-3 text-red-600" role="alert">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          className="portal-small-btn inline-flex items-center gap-1 bg-citius-blue text-white hover:bg-citius-blue/90"
          disabled={connecting}
          onClick={handleConnect}
          type="button"
        >
          {connecting ? (
            <>
              <Loader2 aria-hidden="true" className="size-3 animate-spin" />
              Opening Google…
            </>
          ) : (
            connectLabel
          )}
        </Button>
        {connected ? (
          <Button
            className="portal-small-btn border-red-200 text-red-600 hover:bg-red-50"
            onClick={handleDisconnect}
            type="button"
          >
            Disconnect
          </Button>
        ) : null}
      </div>
    </>
  );
}

export function GoogleDriveConnectionPanel() {
  const { isAuthenticated } = useConvexAuth();
  const status = useQuery(
    api.crm.googleDriveConnection.getConnectionStatus,
    isAuthenticated ? {} : "skip"
  );

  if (status === undefined) {
    return (
      <Panel subtitle="Loading the connection…" title="Google Drive">
        <Loader2 aria-hidden="true" className="size-4 animate-spin text-brand-muted" />
      </Panel>
    );
  }

  const badge = STATE_BADGES[status.state];
  const connected = status.state === "connected" || status.state === "needs_reconnect";

  return (
    <Panel
      action={<Badge label={badge.label} tone={badge.tone} />}
      subtitle="Staff read passport names from Drive folders through this account. Use a Google account made for the CRM, not a person's own account."
      title="Google Drive"
    >
      <div className="space-y-4 text-sm">
        <CallbackOutcome />
        <ConnectionNotices state={status.state} />
        {connected ? <ConnectionDetails status={status} /> : null}
        {status.state === "not_configured" ? null : <ConnectionActions connected={connected} />}
      </div>
    </Panel>
  );
}
