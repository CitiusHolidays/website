"use client";

import { api } from "@convex/_generated/api";
import { useAction, useConvexAuth, useMutation, useQuery } from "convex/react";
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
import { driveFileUrl, driveFolderUrl } from "./driveLinks";

/**
 * Settings, Integrations: the CRM's one Google Drive connection (ADR 0021). An exact Admin
 * connects the dedicated CRM Google account, sees which account is connected, and disconnects
 * it. To change accounts, an Admin disconnects first: connecting waits while the CRM is
 * connected, while Google has not confirmed a revoke, and while another sign-in is finishing.
 * Tokens never reach the browser; Google sends the Admin back here with a plain outcome.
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
    "The Google Drive connection changed while you were signing in, so that sign-in was not kept and Google is asked to remove its access. Start again once the page shows nothing pending.",
  ],
]);

const LET_GO = "This server has let go of Google Drive. Other servers keep their access.";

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

const GOOGLE_PERMISSIONS_PAGE = "myaccount.google.com/permissions";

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
        Still finishing the disconnect from Google. Passport name scans are paused, and connecting
        waits until Google confirms the CRM&apos;s access was removed. Retry removing access below,
        or revoke the CRM&apos;s access at {GOOGLE_PERMISSIONS_PAGE}.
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

function SignInNotice({ status }: { status: ConnectionStatus }) {
  if (!status.signInInProgress) {
    return null;
  }
  return (
    <p className="text-brand-muted" role="status">
      A Google sign-in is still finishing. Connecting is possible again once it ends, within ten
      minutes.
    </p>
  );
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
        Reads files in folders shared with this account; makes, changes and deletes only its own
        files and folders.
      </dd>
    </dl>
  );
}

/** Grants Google never confirmed revoking after every automatic retry: an Admin revokes them. */
function ManualRevocations({ status }: { status: ConnectionStatus }) {
  if (status.manualRevocations.length === 0) {
    return null;
  }
  return (
    <div className="space-y-1 rounded-md border border-red-100 bg-red-50 p-3 text-red-700">
      <p>
        Google did not confirm removing the CRM&apos;s access after repeated tries. Revoke it by
        hand at {GOOGLE_PERMISSIONS_PAGE}, signed in as:
      </p>
      <ul className="list-disc pl-5">
        {status.manualRevocations.map((row) => (
          <li key={row.id}>{row.accountEmail ?? "an account Google did not name"}</li>
        ))}
      </ul>
      <p>Then press Retry removing access.</p>
    </div>
  );
}

type LeftoverTempDocRow = ConnectionStatus["leftoverTempDocs"][number];

function leftoverDescription(row: LeftoverTempDocRow) {
  const count = `${row.count}${row.more ? " or more" : ""}`;
  const copies = row.count === 1 && !row.more ? "copy" : "copies";
  return row.connected
    ? `${count} temporary ${copies} in ${row.accountEmail} that Drive would not delete after repeated tries — delete them in Drive by hand`
    : `${count} temporary ${copies} left in ${row.accountEmail} — delete them in Drive`;
}

/**
 * Temporary OCR copies an Admin deletes in Drive: left in an account the CRM is no longer
 * connected as, or that Drive would not delete. Once deleted, the Admin clears their records.
 */
function LeftoverTempDocs({ status }: { status: ConnectionStatus }) {
  const clearLeftovers = useMutation(api.crm.googleDriveConnection.clearLeftoverTempDocs);
  const toast = usePortalToast();
  const { confirm } = usePortalConfirm();
  if (status.leftoverTempDocs.length === 0) {
    return null;
  }
  const handleCleared = async (row: LeftoverTempDocRow) => {
    await confirm({
      confirmLabel: "Clear the records",
      message: `Have you deleted these temporary copies in ${row.accountEmail}'s Drive? The CRM stops listing them and will not look for them again.`,
      onConfirm: async () => {
        const { cleared } = await clearLeftovers({ accountEmail: row.accountEmail });
        toast.success(
          `${cleared} temporary ${cleared === 1 ? "copy" : "copies"} cleared from the list.`
        );
      },
      title: "Deleted in Drive?",
    });
  };
  return (
    <ul className="space-y-2 rounded-md border border-orange-100 bg-orange-50 p-3 text-orange-700">
      {status.leftoverTempDocs.map((row) => (
        <li className="space-y-1" key={row.accountEmail}>
          <p>
            {leftoverDescription(row)} (they are named citius-passport-name-scan-temp), then say so
            here.
          </p>
          <Button
            className="portal-small-btn border-brand-border bg-white text-brand-dark hover:bg-brand-light/70"
            onClick={() => handleCleared(row)}
            type="button"
          >
            I&apos;ve deleted these in Drive
          </Button>
        </li>
      ))}
    </ul>
  );
}

type LeftoverPassportsRow = ConnectionStatus["leftoverPassports"][number];

/** Why the CRM did not delete these, and what the Admin does about it. */
function leftoverWords({ accountEmail, connected, leaveThem, madeBy }: LeftoverPassportsRow) {
  if (leaveThem) {
    return leaveThem;
  }
  if (madeBy) {
    const maker = madeBy === "live" ? "the live server" : `the server at ${madeBy}`;
    return `Passports of deleted trips in ${accountEmail} that ${maker} made, not this one, so nothing deleted them. If that server still runs, leave them in Drive: they may be its own. If it is an old address of this server, delete them in Drive and say so here.`;
  }
  return connected
    ? `Passports the CRM may not delete, because somebody else put them into a trip's folder in ${accountEmail}. Ask whoever added them to delete them, then say so here.`
    : `Passports left in ${accountEmail}, which is not connected. Connect it again, or delete them in its Drive and say so here.`;
}

/** Where each one is in Drive, and the press once they are deleted there. */
function LeftoverFiles({ onCleared, row }: { onCleared: () => void; row: LeftoverPassportsRow }) {
  return (
    <>
      <ul className="list-disc pl-5">
        {row.files.map(({ driveFileId, kind }, index) => (
          <li key={driveFileId}>
            <a
              className="underline"
              href={kind === "folder" ? driveFolderUrl(driveFileId) : driveFileUrl(driveFileId)}
              rel="noopener noreferrer"
              target="_blank"
            >
              {kind === "folder" ? "A trip's folder" : `Passport ${index + 1}`}
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          </li>
        ))}
      </ul>
      {row.more ? <p>There are more. They show once these are cleared.</p> : null}
      <Button
        className="portal-small-btn border-brand-border bg-white text-brand-dark hover:bg-brand-light/70"
        onClick={onCleared}
        type="button"
      >
        I&apos;ve deleted these in Drive
      </Button>
    </>
  );
}

/**
 * Passports of trips the CRM is done with that only a person can delete (ADR 0023): somebody else
 * put them into the trip's folder, so they belong to that person, or the account that has them is no
 * longer connected, or another server made them. A trip's folder stays as long as such a file is in it.
 */
function LeftoverPassports({ status }: { status: ConnectionStatus }) {
  const clearDeleted = useMutation(api.crm.tripPassportCleanup.clearDeletedByHand);
  const toast = usePortalToast();
  const { confirm } = usePortalConfirm();
  if (status.leftoverPassports.length === 0) {
    return null;
  }
  const handleCleared = async (row: LeftoverPassportsRow) => {
    await confirm({
      confirmLabel: "Clear the records",
      message: `Have you deleted these passports in ${row.accountEmail}'s Drive? The CRM stops listing them and will not look for them again.`,
      onConfirm: async () => {
        const { cleared } = await clearDeleted({
          accountEmail: row.accountEmail,
          driveFileIds: row.files.map(({ driveFileId }) => driveFileId),
        });
        toast.success(`${cleared} ${cleared === 1 ? "record" : "records"} cleared from the list.`);
      },
      title: "Deleted in Drive?",
    });
  };
  return (
    <ul className="space-y-3 rounded-md border border-red-100 bg-red-50 p-3 text-red-700">
      {status.leftoverPassports.map((row) => (
        <li className="space-y-2" key={`${row.accountEmail} ${row.madeBy ?? ""}`}>
          <p>{leftoverWords(row)}</p>
          {row.leaveThem ? null : <LeftoverFiles onCleared={() => handleCleared(row)} row={row} />}
        </li>
      ))}
    </ul>
  );
}

function PendingRevocations({ status }: { status: ConnectionStatus }) {
  const retryRevocations = useAction(api.crm.googleDriveConnectionActions.retryRevocations);
  const toast = usePortalToast();
  const [retrying, setRetrying] = useState(false);
  if (status.pendingRevocations === 0) {
    return null;
  }
  const handleRetry = async () => {
    setRetrying(true);
    try {
      const { attempted, letGo, revoked } = await retryRevocations({});
      if (letGo) {
        toast.success(LET_GO);
      } else if (attempted > 0 && revoked === attempted) {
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
      <p className="text-brand-muted">
        {status.pendingRevocations} Google{" "}
        {status.pendingRevocations === 1 ? "sign-in is" : "sign-ins are"} waiting for Google to
        confirm the CRM&apos;s access was removed.
      </p>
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

function ConnectionActions({
  canConnect,
  canDisconnect,
}: {
  canConnect: boolean;
  canDisconnect: boolean;
}) {
  const startConnection = useAction(api.crm.googleDriveConnectionActions.startConnection);
  const disconnect = useAction(api.crm.googleDriveConnectionActions.disconnect);
  const toast = usePortalToast();
  const { confirm } = usePortalConfirm();
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState("");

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
          const { letGo, revoked } = await disconnect({});
          const done = revoked
            ? "Google Drive disconnected."
            : "Disconnected. Google has not confirmed removing the CRM's access yet; the CRM keeps trying, and connecting waits for it.";
          toast.success(letGo ? LET_GO : done);
        } catch (err) {
          toast.error(formatConvexError(err, "Unable to disconnect Google Drive."));
        }
      },
      title: "Disconnect Google Drive",
    });
  };

  if (!(canConnect || canDisconnect)) {
    return null;
  }
  return (
    <>
      {error ? (
        <p className="rounded-md border border-red-100 bg-red-50 p-3 text-red-600" role="alert">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {canConnect ? (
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
              "Connect Google Drive"
            )}
          </Button>
        ) : null}
        {canDisconnect ? (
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
  // One sign-in at a time, and never while connected or while a revoke is still pending.
  const canConnect =
    (status.state === "not_connected" || status.state === "needs_reconnect") &&
    status.pendingRevocations === 0 &&
    !status.signInInProgress;
  const canDisconnect = status.state === "connected" || status.state === "needs_reconnect";

  return (
    <Panel
      action={<Badge label={badge.label} tone={badge.tone} />}
      subtitle="Staff read passports from Drive folders through this account. Use a Google account made for the CRM, not a person's own account."
      title="Google Drive"
    >
      <div className="space-y-4 text-sm">
        <CallbackOutcome />
        <ConnectionNotices status={status} />
        <SignInNotice status={status} />
        {status.accountEmail ? <ConnectionDetails status={status} /> : null}
        <ManualRevocations status={status} />
        <LeftoverTempDocs status={status} />
        <LeftoverPassports status={status} />
        <PendingRevocations status={status} />
        <ConnectionActions canConnect={canConnect} canDisconnect={canDisconnect} />
      </div>
    </Panel>
  );
}
