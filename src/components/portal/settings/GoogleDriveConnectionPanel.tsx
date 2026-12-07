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
  [
    "superseded",
    "The Google Drive connection changed while you were signing in, so that sign-in was not kept. Start again.",
  ],
]);

const STATE_BADGES = {
  connected: { label: "Connected", tone: "green" },
  needs_reconnect: { label: "Needs reconnecting", tone: "orange" },
  not_configured: { label: "Not set up", tone: "gray" },
  not_connected: { label: "Not connected", tone: "gray" },
  revoke_pending: { label: "Disconnecting", tone: "orange" },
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

function attemptsText(attempts: number | undefined) {
  return attempts ? ` after ${attempts} ${attempts === 1 ? "try" : "tries"}` : "";
}

function ConnectionNotices({ status }: { status: ConnectionStatus }) {
  const { state } = status;
  if (state === "not_configured") {
    return (
      <p className="text-brand-muted">
        Google Drive is not set up for this CRM yet. A developer adds the Google client ID, client
        secret and the backend encryption key (ENCRYPTION_KEY) first (see the Google Drive runbook).
      </p>
    );
  }
  if (state === "revoke_pending") {
    return (
      <p className="rounded-md border border-orange-100 bg-orange-50 p-3 text-orange-700">
        Google has not confirmed removing the CRM&apos;s access yet
        {attemptsText(status.revokeAttempts)}. Passport name scans are paused and the CRM keeps
        trying. Try again now, or remove the CRM&apos;s access from the Google account&apos;s
        security page.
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

function PendingRevocations({ status }: { status: ConnectionStatus }) {
  const retryRevocations = useAction(api.crm.googleDriveConnectionActions.retryRevocations);
  const toast = usePortalToast();
  const [retrying, setRetrying] = useState(false);
  const pending = status.state === "revoke_pending" || status.pendingRevocations > 0;
  if (!pending) {
    return null;
  }
  const handleRetry = async () => {
    setRetrying(true);
    try {
      const { attempted, revoked } = await retryRevocations({});
      if (attempted > 0 && revoked === attempted) {
        toast.success("Google confirmed removing the CRM's access.");
      } else {
        toast.error("Google has not confirmed yet. The CRM keeps trying.");
      }
    } catch (err) {
      toast.error(formatConvexError(err, "Unable to retry. Try again."));
    }
    setRetrying(false);
  };
  return (
    <div className="space-y-2">
      {status.pendingRevocations > 0 ? (
        <p className="text-brand-muted">
          {status.pendingRevocations} earlier Google{" "}
          {status.pendingRevocations === 1 ? "sign-in is" : "sign-ins are"} waiting for Google to
          confirm the CRM&apos;s access was removed.
        </p>
      ) : null}
      <Button
        className="portal-small-btn border-brand-border bg-brand-light text-brand-dark hover:bg-brand-light/70"
        disabled={retrying}
        onClick={handleRetry}
        type="button"
      >
        {retrying ? "Retrying…" : "Retry removing access"}
      </Button>
    </div>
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
              : "Google has not confirmed removing the CRM's access yet. Scans are paused and the CRM keeps trying."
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
  const hasAccount = connected || status.state === "revoke_pending";

  return (
    <Panel
      action={<Badge label={badge.label} tone={badge.tone} />}
      subtitle="Staff read passport names from Drive folders through this account. Use a Google account made for the CRM, not a person's own account."
      title="Google Drive"
    >
      <div className="space-y-4 text-sm">
        <CallbackOutcome />
        <ConnectionNotices status={status} />
        {hasAccount ? <ConnectionDetails status={status} /> : null}
        <PendingRevocations status={status} />
        {status.state === "not_configured" ? null : <ConnectionActions connected={connected} />}
      </div>
    </Panel>
  );
}
