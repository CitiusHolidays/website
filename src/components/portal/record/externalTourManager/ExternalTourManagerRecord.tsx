"use client";

import { api } from "@convex/_generated/api";
import { useQuery } from "convex/react";
import { useState } from "react";
import { usePortalToast } from "@/components/portal/PortalToast";
import { NOTHING_CHANGED } from "@/lib/portal/modalCommands/saveChanges";
import { closeRecordLink, openRecordLink } from "@/lib/portal/recordLink";
import { AppAccessPanel } from "../../travel/externalTourManagers/AppAccessPanel";
import { AssignmentHistory } from "../../travel/externalTourManagers/ProfileAssignments";
import { ProfileForm } from "../../travel/externalTourManagers/ProfileForm";
import { profileColumns } from "../../travel/externalTourManagers/profileColumns";
import type { Profile } from "../../travel/externalTourManagers/profileTypes";
import { Badge } from "../../workspace/portalWorkspaceListUi";
import { columnFacts } from "../columnFacts";
import { RecordGate } from "../ListRecord";
import { RecordBody, RecordHeader, RecordTitle } from "../RecordDocument";
import { type RecordFact, RecordSection } from "../RecordSection";
import { listedRow } from "../useRecordRow";

const AREA = "External tour managers";
const NOUN = "profile";
const KIND = "externalTourManager";
const SAVED = "Profile saved.";
const FETCHING = { canFetch: true };
const COLUMNS = profileColumns({ canManage: false, includeInactive: false });

/** One external tour manager: who they are, what they can sign in to and what they were assigned. */
export function ExternalTourManagerRecord({
  id,
  rows,
}: {
  id: string;
  rows: readonly Profile[] | undefined;
}) {
  const listed = listedRow(rows, id);
  const read = useQuery(
    api.crm.externalTourManagerProfiles.get,
    listed ? "skip" : { profileId: id }
  );
  return (
    <RecordGate<Profile> area={AREA} noun={NOUN} readable row={listed ?? read} workspace={FETCHING}>
      {(profile) => <ProfileDocument profile={profile} />}
    </RecordGate>
  );
}

/** The form for a person who is not listed yet, for those who manage profiles. */
export function NewExternalTourManager({ canManage }: { canManage: boolean | undefined }) {
  const toast = usePortalToast();
  const saved = (id: string) => {
    openRecordLink({ id, kind: KIND });
    toast.success(SAVED);
  };
  return (
    <RecordGate<true>
      area={AREA}
      noun={NOUN}
      readable
      row={canManage === false ? null : canManage}
      workspace={FETCHING}
    >
      {() => (
        <>
          <RecordHeader area={AREA} code="New profile" noun={NOUN} state="Not saved yet" />
          <RecordBody>
            <RecordTitle title="Add external tour manager" />
            <ProfileForm onCancel={closeRecordLink} onSaved={saved} profile={null} />
          </RecordBody>
        </>
      )}
    </RecordGate>
  );
}

function experienceFacts(profile: Profile): RecordFact[] {
  return [
    ...columnFacts(COLUMNS, profile, ["destinations", "experience"], { wide: ["destinations"] }),
    { id: "summary", label: "Tour experience", value: profile.experienceSummary, wide: true },
  ];
}

function historyFacts(profile: Profile): RecordFact[] {
  const source =
    profile.reportedPastToursSource === "self_reported"
      ? "Tour manager reported"
      : "Staff recorded";
  const tours = {
    id: "tours",
    label: "Past tours",
    value:
      profile.reportedPastTours === null
        ? null
        : `${profile.reportedPastTours} past tours · ${source}`,
    wide: true,
  };
  return profile.reportedPastToursNote
    ? [
        tours,
        {
          id: "note",
          label: "Source and context",
          value: profile.reportedPastToursNote,
          wide: true,
        },
      ]
    : [tours];
}

function ProfileDocument({ profile }: { profile: Profile }) {
  const [editing, setEditing] = useState(false);
  const toast = usePortalToast();
  const { active, canManage, name } = profile;
  const edit = { id: "edit", label: "Edit profile", onSelect: () => setEditing(true) };
  const saved = (_id: string, written: boolean) => {
    setEditing(false);
    toast.success(written ? SAVED : NOTHING_CHANGED);
  };
  return (
    <>
      <RecordHeader
        area={AREA}
        code={name}
        main={canManage && !editing ? edit : null}
        noun={NOUN}
        state={<Badge label={active ? "Active" : "Inactive"} tone={active ? "green" : "gray"} />}
      />
      {editing ? (
        <RecordBody key="edit">
          <RecordTitle title={`Edit ${name}`} />
          <ProfileForm onCancel={() => setEditing(false)} onSaved={saved} profile={profile} />
        </RecordBody>
      ) : (
        <RecordBody key="read">
          <RecordTitle title={name} />
          <div className="mt-6">
            <RecordSection
              facts={columnFacts(COLUMNS, profile, ["email", "phone"], { wide: ["email"] })}
              title="Contact"
            />
            <RecordSection facts={experienceFacts(profile)} title="Experience" />
            <RecordSection facts={historyFacts(profile)} title="Reported history" />
            {canManage ? <AppAccessPanel profile={profile} /> : null}
            <AssignmentHistory profile={profile} />
          </div>
        </RecordBody>
      )}
    </>
  );
}
