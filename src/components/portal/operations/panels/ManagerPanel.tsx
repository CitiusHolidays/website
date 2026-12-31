"use client";

import { api } from "@convex/_generated/api";
import { useQuery } from "convex/react";
import { AppAccessPanel } from "../../travel/externalTourManagers/AppAccessPanel";
import { AssignmentHistory } from "../../travel/externalTourManagers/ProfileAssignments";
import { ProfileForm } from "../../travel/externalTourManagers/ProfileForm";
import type { Profile } from "../../travel/externalTourManagers/profileTypes";
import { useOperations } from "../operationsContext";
import { useManagers } from "../useManagers";
import { Facts } from "./LookPanel";
import { PanelBody, PanelMessage } from "./panelParts";

function StaffManager({ id }: { id: string }) {
  const managers = useManagers();
  const manager = managers?.find((one) => one.id === id);
  return manager ? (
    <PanelBody title={manager.name} why="Citius staff. Their details are changed in Team.">
      <Facts
        facts={[
          ["Based in", manager.base],
          ["Phone", manager.phone],
          ["Email", manager.email],
        ]}
      />
    </PanelBody>
  ) : (
    <PanelMessage busy={!managers}>
      {managers ? "This person is not here any more." : "Opening…"}
    </PanelMessage>
  );
}

/** The switch is there for whoever may turn it. The server refuses everybody else. */
function SignInAndTrips({ profile }: { profile: Profile }) {
  return (
    <>
      {profile.canManage ? (
        <>
          <h4 className="ops-sub">Can sign in to the app</h4>
          <AppAccessPanel profile={profile} />
        </>
      ) : null}
      <h4 className="ops-sub">Trips</h4>
      <AssignmentHistory profile={profile} />
    </>
  );
}

/** Somebody from outside: who they are, whether they can sign in, and what they led. */
function OutsideManager({ id }: { id: string }) {
  const { close, finish, reader } = useOperations();
  const profile = useQuery(
    api.crm.externalTourManagerProfiles.get,
    id === "new" ? "skip" : { profileId: id }
  );
  if (id === "new" && !reader.canChooseTourManager) {
    return <PanelMessage>Only the Operations Head can add a tour manager.</PanelMessage>;
  }
  if (id !== "new" && !profile) {
    return (
      <PanelMessage busy={profile === undefined}>
        {profile === undefined ? "Opening…" : "This person is not here any more."}
      </PanelMessage>
    );
  }
  return (
    <PanelBody title={profile?.name ?? "Add a tour manager"}>
      {reader.canChooseTourManager ? (
        <ProfileForm
          onCancel={close}
          onSaved={(_id, written) => finish({ message: written ? "Saved." : "Nothing changed." })}
          profile={profile ?? null}
        />
      ) : (
        <Facts
          facts={[
            ["Knows", profile?.destinations.join(", ") ?? ""],
            ["Phone", profile?.phone ?? ""],
            ["Email", profile?.email ?? ""],
          ]}
        />
      )}
      {profile ? <SignInAndTrips profile={profile} /> : null}
    </PanelBody>
  );
}

/** `manager.staff.<id>`, `manager.profile.<id>` or `manager.profile.new`. */
export function ManagerPanel({ id }: { id: string }) {
  const [kind, own = ""] = id.split(".");
  return kind === "staff" ? <StaffManager id={own} /> : <OutsideManager id={own} />;
}
