"use client";

import { api } from "@convex/_generated/api";
import { useMutation } from "convex/react";
import { useState } from "react";
import { RecordSection } from "@/components/portal/record/RecordSection";
import { Button } from "@/components/ui/application-button";
import { travelError } from "../travelPresentation";
import type { Profile } from "./profileTypes";

function appAccessSummary(profile: Profile) {
  const { onboarding, status } = profile.appAccess;
  if (status === "none") {
    return "Off. This tour manager cannot sign in to the app or the CRM.";
  }
  if (status === "disabled") {
    return "Off. Access was turned off; their assignments are kept and they cannot sign in.";
  }
  if (onboarding === "ready") {
    return `On. They sign in with ${profile.email} and see only the Job Cards they are assigned to.`;
  }
  return `On, setup pending. A setup email went to ${profile.email}. They can sign in once they set a password.`;
}

/**
 * App and CRM access for one external tour manager (owner decision, 7 Nov 2026). Only the
 * Operations Head and directors/admins see it. On gives a narrowed Tour Manager login for the
 * Job Cards they are assigned to; off refuses that login at once. Nothing expires on its own.
 */
export function AppAccessPanel({ profile }: { profile: Profile }) {
  const setAppAccess = useMutation(api.crm.externalTourManagerProfiles.setAppAccess);
  const [busy, setBusy] = useState(false);
  const [confirmingOff, setConfirmingOff] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const enabled = profile.appAccess.status === "enabled";
  const pending = enabled && profile.appAccess.onboarding !== "ready";
  const apply = async (next: boolean, done: string) => {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await setAppAccess({ enabled: next, profileId: profile.id });
      setStatus(done);
    } catch (failure) {
      setError(travelError(failure, "Access could not be changed. Try again."));
    }
    setConfirmingOff(false);
    setBusy(false);
  };
  const toggle = async () => {
    if (enabled) {
      setConfirmingOff(true);
      return;
    }
    await apply(
      true,
      "Access turned on. A setup email is on its way if they have not set a password."
    );
  };
  const turnOff = () => apply(false, "Access turned off.");
  const keepOn = () => setConfirmingOff(false);
  const resend = () => apply(true, "Setup email sent again.");
  const accessSwitch = (
    <button
      aria-checked={enabled}
      aria-label="App and CRM access"
      className="inline-flex min-h-9 pointer-coarse:min-h-11 shrink-0 items-center gap-2.5 rounded-lg font-medium text-brand-dark text-sm disabled:opacity-60"
      disabled={busy || confirmingOff || !(enabled || profile.email)}
      onClick={toggle}
      role="switch"
      type="button"
    >
      {enabled ? "On" : "Off"}
      <span
        aria-hidden
        className={`h-6 w-11 rounded-full p-1 transition-colors ${enabled ? "bg-citius-blue" : "bg-portal-control"}`}
      >
        <span
          className={`block size-4 rounded-full bg-white transition-transform motion-reduce:transition-none ${enabled ? "translate-x-5" : ""}`}
        />
      </span>
    </button>
  );
  return (
    <RecordSection action={accessSwitch} title="App and CRM access">
      <p className="text-brand-dark text-sm">{appAccessSummary(profile)}</p>
      <p className="mt-3 text-[length:var(--portal-meta-size)] text-brand-muted">
        With access they see their assigned Job Cards, their own group's travellers, visa and ticket
        rows, field headcounts and announcements, the post-tour feedback and report for those trips,
        and their own trip expenses. Passports open only in the app during the trip. Nothing else,
        and no leave or HR records. Access stays on until someone turns it off.
      </p>
      {enabled || profile.email ? null : (
        <p className="mt-3 text-sm">Add an email to the profile first: it becomes their sign-in.</p>
      )}
      {confirmingOff ? (
        <div className="mt-4 border-brand-border border-t pt-4">
          <p className="font-medium text-sm">
            Turn off access for {profile.name}? They lose access to the app and the CRM at once.
          </p>
          <div className="mt-3 flex flex-wrap gap-3">
            <Button disabled={busy} loading={busy} onClick={turnOff} type="button" variant="danger">
              Turn off access
            </Button>
            <Button disabled={busy} onClick={keepOn} type="button" variant="small">
              Keep access
            </Button>
          </div>
        </div>
      ) : null}
      {pending && !confirmingOff ? (
        <Button
          className="mt-4"
          disabled={busy}
          loading={busy}
          onClick={resend}
          type="button"
          variant="small"
        >
          Resend setup email
        </Button>
      ) : null}
      <p aria-live="polite" className="mt-3 text-brand-muted text-sm empty:hidden" role="status">
        {status}
      </p>
      {error ? (
        <p className="mt-3 text-portal-danger text-sm" role="alert">
          {error}
        </p>
      ) : null}
    </RecordSection>
  );
}
