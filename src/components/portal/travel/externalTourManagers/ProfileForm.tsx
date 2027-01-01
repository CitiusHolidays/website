"use client";

import { api } from "@convex/_generated/api";
import { useMutation } from "convex/react";
import { useId, useState } from "react";
import { PortalForm } from "@/components/portal/PortalForm";
import { Input, Textarea } from "@/components/portal/PortalModalForm";
import { useReportUnsavedChanges } from "@/components/portal/PortalUnsavedChanges";
import { useReportRecordBusy } from "@/components/portal/record/recordDrawerContext";
import { SavingFields } from "@/components/portal/SavingFields";
import { useClashMutation } from "@/components/portal/useClashMutation";
import { Button } from "@/components/ui/application-button";
import { inputVariants } from "@/components/ui/application-field-variants";
import {
  allTogether,
  ChangedMeanwhileError,
  changedFields,
  startFromSaved,
} from "@/lib/portal/recordChanges";
import { travelError } from "../travelPresentation";
import type { Profile } from "./profileTypes";

interface ProfileDraft {
  active: boolean;
  destinations: string;
  email: string;
  experienceSummary: string;
  experienceYears: string;
  name: string;
  phone: string;
  reportedPastTours: string;
  reportedPastToursNote: string;
  reportedPastToursSource: "self_reported" | "staff_recorded";
}
const blankProfile: ProfileDraft = {
  active: true,
  destinations: "",
  email: "",
  experienceSummary: "",
  experienceYears: "",
  name: "",
  phone: "",
  reportedPastTours: "",
  reportedPastToursNote: "",
  reportedPastToursSource: "self_reported",
};
function profileDraft(profile: Profile | null): ProfileDraft {
  return profile
    ? {
        ...profile,
        destinations: profile.destinations.join(", "),
        experienceYears: profile.experienceYears === null ? "" : String(profile.experienceYears),
        reportedPastTours:
          profile.reportedPastTours === null ? "" : String(profile.reportedPastTours),
      }
    : blankProfile;
}

/** A reported count and where it came from are one statement. */
const HISTORY = allTogether(
  "reportedPastTours",
  "reportedPastToursNote",
  "reportedPastToursSource"
);

const numberOrNull = (text: string) => (text ? Number(text) : null);

function profileValues(draft: ProfileDraft) {
  return {
    destinations: draft.destinations
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
    email: draft.email,
    experienceSummary: draft.experienceSummary,
    experienceYears: numberOrNull(draft.experienceYears),
    name: draft.name,
    phone: draft.phone,
    reportedPastTours: numberOrNull(draft.reportedPastTours),
    reportedPastToursNote: draft.reportedPastToursNote,
    reportedPastToursSource: draft.reportedPastToursSource,
  };
}

/** Saved values as this form's fields hold them. */
const draftValues = (now: ChangedMeanwhileError["now"]): Partial<ProfileDraft> =>
  Object.fromEntries(
    Object.entries(now).map(([field, value]) => {
      if (field === "active") {
        return [field, value];
      }
      return [field, Array.isArray(value) ? value.join(", ") : String(value ?? "")];
    })
  );

export function ProfileForm({
  profile,
  onSaved,
  onCancel,
}: {
  profile: Profile | null;
  /** `written` is false when there was nothing to save. */
  onSaved: (id: string, written: boolean) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState(() => profileDraft(profile));
  const [opened, setOpened] = useState(draft);
  const signInEmail = Boolean(profile && profile.appAccess.status !== "none");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useReportUnsavedChanges(JSON.stringify(draft) !== JSON.stringify(opened));
  useReportRecordBusy(busy);
  const create = useMutation(api.crm.externalTourManagerProfiles.create);
  const update = useClashMutation(api.crm.externalTourManagerProfiles.update);
  const change = (field: Exclude<keyof ProfileDraft, "active">) => (value: string) =>
    setDraft((current) => ({ ...current, [field]: value }));
  const chooseSource = (event: React.ChangeEvent<HTMLSelectElement>) =>
    change("reportedPastToursSource")(event.target.value);
  const active = (event: React.ChangeEvent<HTMLInputElement>) =>
    setDraft((current) => ({ ...current, active: event.target.checked }));
  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = profileValues(draft);
    const edits = changedFields({
      current: { ...fields, active: draft.active },
      opened: { ...profileValues(opened), active: opened.active },
      together: HISTORY,
    });
    if (profile && !edits) {
      onSaved(profile.id, false);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = profile
        ? await update({
            ...fields,
            active: draft.active,
            profileId: profile.id,
            seen: edits?.seen,
          })
        : await create(fields);
      onSaved(result.id, true);
    } catch (failure) {
      if (failure instanceof ChangedMeanwhileError) {
        const from = startFromSaved(draft, opened, draftValues(failure.now));
        setDraft(from.draft);
        setOpened(from.opened);
      }
      setError(
        travelError(
          failure,
          "The profile could not be saved. Your details are still here. Try again."
        )
      );
    }
    setBusy(false);
  };
  return (
    <PortalForm className="@container mt-5" onSubmit={save} saving="heldInside">
      <SavingFields className="min-w-0 space-y-5" saving={busy}>
        <div className="grid @md:grid-cols-2 gap-5">
          <div className="@md:col-span-2">
            <Input
              disabled={busy}
              label="Full name"
              maxLength={160}
              onChange={change("name")}
              required
              value={draft.name}
            />
          </div>
          <Input
            autoComplete="email"
            disabled={busy}
            help={
              signInEmail
                ? "This email is their app and CRM sign-in. Ask an administrator to change it."
                : ""
            }
            label="Email"
            onChange={change("email")}
            readOnly={signInEmail}
            type="email"
            value={draft.email}
          />
          <Input
            autoComplete="tel"
            disabled={busy}
            label="Phone"
            onChange={change("phone")}
            placeholder="Include country code"
            type="tel"
            value={draft.phone}
          />
        </div>
        <p className="text-[length:var(--portal-meta-size)] text-brand-muted">
          Add an email or phone so the team can reuse the right person.
        </p>
        <Input
          disabled={busy}
          help="Separate destinations with commas. Leave unknown experience blank."
          label="Destinations handled"
          onChange={change("destinations")}
          placeholder="Greece, Italy, Switzerland"
          value={draft.destinations}
        />
        <div className="max-w-60">
          <Input
            disabled={busy}
            label="Years of experience, optional"
            max={60}
            min={0}
            onChange={change("experienceYears")}
            step="0.5"
            type="number"
            value={draft.experienceYears}
          />
        </div>
        <Textarea
          disabled={busy}
          label="Tour experience"
          maxLength={1500}
          onChange={change("experienceSummary")}
          placeholder="Group types, languages, local knowledge and relevant tour work"
          value={draft.experienceSummary}
        />
        <section className="space-y-4 border-brand-border border-t pt-5">
          <h3 className="font-heading font-semibold text-base">Reported history</h3>
          <div className="grid @md:grid-cols-2 gap-5">
            <Input
              disabled={busy}
              label="Past tours, optional"
              max={10_000}
              min={0}
              onChange={change("reportedPastTours")}
              step={1}
              type="number"
              value={draft.reportedPastTours}
            />
            <label className="block" htmlFor={`${id}-source`}>
              <span className="mb-1.5 block font-medium text-brand-dark text-sm">
                History source
              </span>
              <select
                className={`${inputVariants({ surface: "staff" })} portal-field`}
                disabled={busy}
                id={`${id}-source`}
                onChange={chooseSource}
                value={draft.reportedPastToursSource}
              >
                <option value="self_reported">Tour manager reported</option>
                <option value="staff_recorded">Staff recorded</option>
              </select>
            </label>
          </div>
          <Textarea
            disabled={busy}
            label="Source and context"
            maxLength={1000}
            onChange={change("reportedPastToursNote")}
            placeholder="Where this history came from and when it was recorded"
            required={draft.reportedPastTours !== ""}
            rows={3}
            value={draft.reportedPastToursNote}
          />
        </section>
        {profile ? (
          <label className="flex min-h-11 cursor-pointer items-center gap-3">
            <input checked={draft.active} disabled={busy} onChange={active} type="checkbox" />
            <span className="text-sm">Use for new assignments</span>
          </label>
        ) : null}
        {error ? (
          <p className="text-portal-danger text-sm" role="alert">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-3">
          <Button disabled={busy} loading={busy} type="submit" variant="primary">
            Save profile
          </Button>
          <Button disabled={busy} onClick={onCancel} type="button" variant="outline">
            Cancel
          </Button>
        </div>
      </SavingFields>
    </PortalForm>
  );
}
