"use client";

import { type LocationReading, needsAwayReason } from "@convex/crm/officeCheckInVerification";
import { Loader2 } from "lucide-react";
import { useRef, useState } from "react";
import type { OfficeCheckInAction } from "@/lib/officeCheckIn/contracts";
import { readLocation } from "@/lib/officeCheckIn/location";
import { useReloadWhenPageBlocksLocation } from "@/lib/officeCheckIn/pagePolicy";
import {
  chronological,
  dayStatusFor,
  describeCheckInError,
  describeEnforcement,
  describeLocationProblem,
  describeRule,
  formatOfficeTime,
  formatSessionSpan,
  formatSessionsLine,
  formatWorkDate,
  type LocationHelpPlatform,
  locationHelpPlatform,
  needsLocationHelp,
} from "@/lib/officeCheckIn/presentation";
import { submitOfficeCheckIn } from "@/lib/officeCheckIn/submit";
import { Panel } from "../portalWorkspaceListUi";
import { AwayLocationNote } from "./AwayLocationNote";
import { AwayReasonPicker } from "./AwayReasonPicker";
import { DeleteSessionForm } from "./DeleteSessionForm";
import { LocationHelp } from "./LocationHelp";
import {
  AttentionLine,
  DayStatusBadge,
  OfficeDialog,
  OutcomeBadge,
  SignalList,
} from "./OfficeCheckInParts";
import type { CheckInRecord, MyCheckInStatus } from "./officeCheckInTypes";

type ClockPhase = "idle" | "locating" | "sending";

interface ClockFeedback {
  /** Set when the browser didn't share a location that could have been turned on. */
  locationHelp?: { platform: LocationHelpPlatform | null };
  message: string;
  tone: "error" | "info";
}

const NOT_REQUESTED: LocationReading = { kind: "not_requested" };

function successMessage(action: OfficeCheckInAction, replayed: boolean) {
  if (replayed) {
    return action === "clock_in"
      ? "You were already clocked in. Nothing changed."
      : "You were already clocked out. Nothing changed.";
  }
  return action === "clock_in" ? "Clock-in recorded." : "Clock-out recorded.";
}

/**
 * Owns one Clock in / Clock out press: an optional single location reading,
 * then one POST to the check-in route. A second press while one is running is
 * ignored.
 */
function useClockAction(needsLocation: boolean) {
  const [phase, setPhase] = useState<ClockPhase>("idle");
  const [feedback, setFeedback] = useState<ClockFeedback | null>(null);
  const inFlightRef = useRef(false);

  const run = async (action: OfficeCheckInAction) => {
    if (inFlightRef.current) {
      return;
    }
    inFlightRef.current = true;
    setFeedback(null);
    let location = NOT_REQUESTED;
    if (needsLocation) {
      setPhase("locating");
      location = await readLocation();
    }
    setPhase("sending");
    const result = await submitOfficeCheckIn({ action, location });
    inFlightRef.current = false;
    setPhase("idle");
    if (!result.ok) {
      setFeedback({ message: describeCheckInError(result.code), tone: "error" });
      return;
    }
    const message = successMessage(action, result.replayed);
    if (location.kind !== "error") {
      setFeedback({ message, tone: "info" });
      return;
    }
    const next: ClockFeedback = {
      message: `${message} ${describeLocationProblem(location.code)}`,
      tone: "info",
    };
    if (needsLocationHelp(location.code)) {
      next.locationHelp = { platform: locationHelpPlatform(navigator) };
    }
    setFeedback(next);
  };

  return { feedback, phase, run };
}

function busyLabel(phase: ClockPhase) {
  return phase === "locating" ? "Getting your location…" : "Recording…";
}

const LOCATION_NOTE_ID = "office-check-in-location-note";

function ClockButton({
  action,
  describedBy,
  idleLabel,
  onPress,
  phase,
}: {
  action: OfficeCheckInAction;
  describedBy?: string;
  idleLabel: string;
  onPress: (action: OfficeCheckInAction) => void;
  phase: ClockPhase;
}) {
  const busy = phase !== "idle";
  const text = busy ? busyLabel(phase) : idleLabel;
  // Stays focusable while busy (aria-disabled, not disabled) so keyboard focus
  // is not dropped to the page when the press starts; useClockAction ignores
  // repeat presses until the first one finishes.
  const handlePress = () => {
    if (!busy) {
      onPress(action);
    }
  };
  return (
    <button
      aria-busy={busy || undefined}
      aria-describedby={describedBy}
      aria-disabled={busy || undefined}
      className="portal-primary-btn min-h-12! w-full px-6 text-base aria-disabled:cursor-progress aria-disabled:opacity-80 sm:w-auto sm:min-w-48 sm:justify-self-start"
      onClick={handlePress}
      type="button"
    >
      {busy ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : null}
      {text}
    </button>
  );
}

function reviewNote(record: CheckInRecord) {
  if (record.source === "manager_entry") {
    return record.review
      ? `Entered by ${record.review.reviewerName}: ${record.review.reason}`
      : "Entered by a manager.";
  }
  if (record.admission === "pending_review") {
    return "A manager will review this check-in before it counts.";
  }
  if (record.review) {
    const verb = record.review.decision === "accepted" ? "Accepted" : "Rejected";
    return `${verb} by ${record.review.reviewerName}: ${record.review.reason}`;
  }
  return null;
}

function TimeFigure({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[length:var(--portal-meta-size)] text-brand-muted">{label}</dt>
      <dd className="mt-0.5 font-heading font-semibold text-2xl text-brand-dark tabular-nums">
        {value}
      </dd>
    </div>
  );
}

/** One check's result: a badge, and the reasons only when it didn't pass. */
function CheckResult({
  awayReason,
  label,
  record,
}: {
  awayReason: CheckInRecord["awayReason"];
  label: string;
  record: CheckInRecord["clockIn"];
}) {
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-brand-dark text-sm">{label}</span>
        <OutcomeBadge awayReason={awayReason} outcome={record.outcome} />
      </div>
      {record.outcome === "pass" ? null : <SignalList awayReason={awayReason} record={record} />}
    </div>
  );
}

/** The away question shows only while clocked in, and until a manager has reviewed the session. */
function asksWhereWorking(record: CheckInRecord) {
  return record.status === "open" && needsAwayReason(record) && !record.review;
}

function TodayRecord({ record, timeZone }: { record: CheckInRecord; timeZone: string }) {
  const note = reviewNote(record);
  return (
    <div className="grid content-start gap-4">
      <dl className="grid grid-cols-2 gap-4">
        <TimeFigure label="Clocked in" value={formatOfficeTime(record.clockInAt, timeZone)} />
        <TimeFigure label="Clocked out" value={formatOfficeTime(record.clockOutAt, timeZone)} />
      </dl>
      {record.source === "self" ? (
        <CheckResult
          awayReason={record.awayReason}
          label="Clock-in check"
          record={record.clockIn}
        />
      ) : null}
      {record.clockOut ? (
        <CheckResult
          awayReason={record.awayReason}
          label="Clock-out check"
          record={record.clockOut}
        />
      ) : null}
      <AwayLocationNote record={record} timeZone={timeZone} viewer="self" />
      {note ? (
        <p className="text-[length:var(--portal-meta-size)] text-brand-muted">{note}</p>
      ) : null}
      {record.correctedAt ? (
        <p className="text-[length:var(--portal-meta-size)] text-brand-muted">
          A manager corrected these times.
        </p>
      ) : null}
    </div>
  );
}

/**
 * Today's sessions in one line ("09:12 → 13:00 · 14:05 → open"). An Admin
 * gets one row per session with a small Delete, so test data can be wiped.
 */
function TodaySessions({
  onDelete,
  status,
}: {
  onDelete: ((session: CheckInRecord) => void) | null;
  status: MyCheckInStatus;
}) {
  const { sessions, timeZone } = status;
  if (!onDelete) {
    return sessions.length > 1 ? (
      <p className="text-brand-dark text-sm tabular-nums">
        <span className="text-brand-muted">Today: </span>
        {formatSessionsLine(sessions, timeZone)}
      </p>
    ) : null;
  }
  return (
    <div className="grid gap-1">
      <p className="text-[length:var(--portal-meta-size)] text-brand-muted" id={SESSIONS_LABEL_ID}>
        Today's sessions
      </p>
      <ul aria-labelledby={SESSIONS_LABEL_ID} className="grid gap-1">
        {chronological(sessions).map((session) => {
          const span = formatSessionSpan(session, timeZone);
          const remove = () => onDelete(session);
          return (
            <li className="flex items-center justify-between gap-3" key={session._id}>
              <span className="text-brand-dark text-sm tabular-nums">{span}</span>
              <button
                aria-label={`Delete session ${span}`}
                className="portal-quiet-btn"
                onClick={remove}
                type="button"
              >
                Delete
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const SESSIONS_LABEL_ID = "office-check-in-today-sessions";

function DeleteOwnSessionDialog({
  onClose,
  session,
  timeZone,
  workDate,
}: {
  onClose: () => void;
  session: CheckInRecord | null;
  timeZone: string;
  workDate: string;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <OfficeDialog busy={busy} onClose={onClose} open={Boolean(session)}>
      {session ? (
        <DeleteSessionForm
          deletion="erase"
          onBack={null}
          onBusyChange={setBusy}
          onDone={onClose}
          personName={null}
          session={session}
          subtitle={`Your session on ${formatWorkDate(workDate)} · times in ${timeZone}`}
          timeZone={timeZone}
        />
      ) : null}
    </OfficeDialog>
  );
}

function blockedReason(status: MyCheckInStatus) {
  if (!status.hasStaffProfile) {
    return "Your staff profile isn't active, so you can't clock in. Contact an admin.";
  }
  if (!status.office) {
    return "You aren't assigned to an office yet. Ask an admin to assign you, then come back to clock in.";
  }
  if (!status.office.active) {
    return "Your office is marked inactive. Ask an admin to check your office assignment.";
  }
  return null;
}

/** Clock out while a session is open; otherwise clock in, or clock in again after a break. */
function nextAction(status: MyCheckInStatus) {
  if (status.hasOpenSession) {
    return { action: "clock_out", label: "Clock out" } as const;
  }
  const label = status.sessions.length > 0 ? "Clock in again" : "Clock in";
  return { action: "clock_in", label } as const;
}

function DayAction({
  status,
  clock,
}: {
  clock: ReturnType<typeof useClockAction>;
  status: MyCheckInStatus;
}) {
  const blocked = blockedReason(status);
  if (blocked) {
    return <p className="text-brand-dark text-sm">{blocked}</p>;
  }
  const { action, label } = nextAction(status);
  const showLocationNote = status.rule.needsLocation;
  return (
    <div className="grid gap-2">
      <ClockButton
        action={action}
        describedBy={showLocationNote ? LOCATION_NOTE_ID : undefined}
        idleLabel={label}
        onPress={clock.run}
        phase={clock.phase}
      />
      {showLocationNote ? (
        <p
          className="max-w-prose text-[length:var(--portal-meta-size)] text-brand-muted"
          id={LOCATION_NOTE_ID}
        >
          Your browser asks for your location once, when you press the button. It isn't tracked
          after that.
        </p>
      ) : null}
    </div>
  );
}

/** Whether I'm in, and since when. The badge beside it says whether the check-in counts. */
function dayHeadline({ timeZone, today }: MyCheckInStatus) {
  if (!today) {
    return "Not clocked in yet";
  }
  return today.status === "open"
    ? `In since ${formatOfficeTime(today.clockInAt, timeZone)}`
    : `Out since ${formatOfficeTime(today.clockOutAt, timeZone)}`;
}

/** "Pune office" rather than "Pune office, Pune" when the name already says the city. */
function officeLabel(office: { city: string | null; name: string }) {
  const { city, name } = office;
  if (!city || name.toLowerCase().includes(city.toLowerCase())) {
    return name;
  }
  return `${name}, ${city}`;
}

export function MyDayPanel({ status }: { status: MyCheckInStatus }) {
  useReloadWhenPageBlocksLocation(status.rule.needsLocation);
  const clock = useClockAction(status.rule.needsLocation);
  const [deleting, setDeleting] = useState<CheckInRecord | null>(null);
  // Only Admin may delete their own sessions; Directors never delete their own.
  const onDelete = status.deletion === "erase" ? setDeleting : null;
  const closeDelete = () => setDeleting(null);
  const officeName = status.office ? officeLabel(status.office) : "No office assigned";
  return (
    <Panel subtitle={`${officeName} · ${formatWorkDate(status.workDate)}`} title="My day">
      <div className="grid gap-6 md:grid-cols-2 md:gap-8">
        <div className="grid content-start gap-4">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <p className="font-heading font-semibold text-2xl text-brand-dark tabular-nums">
              {dayHeadline(status)}
            </p>
            {status.today ? <DayStatusBadge status={dayStatusFor(status.today)} /> : null}
          </div>
          <DayAction clock={clock} status={status} />
          <div aria-live="polite" className="text-sm empty:-mt-4" role="status">
            {clock.feedback?.tone === "info" ? (
              <p className="text-brand-dark">{clock.feedback.message}</p>
            ) : null}
          </div>
          {clock.feedback?.tone === "error" ? (
            <p className="portal-form-alert" role="alert">
              {clock.feedback.message}
            </p>
          ) : null}
          {status.office ? (
            <div className="grid gap-1">
              <p className="text-pretty text-[length:var(--portal-meta-size)] text-brand-dark">
                {describeRule(status.rule.requirement)}
              </p>
              <p className="text-[length:var(--portal-meta-size)] text-brand-muted">
                {describeEnforcement(status.rule.enforcementMode)}
              </p>
            </div>
          ) : null}
          {status.today && asksWhereWorking(status.today) ? (
            <AwayReasonPicker session={status.today} />
          ) : null}
          {clock.feedback?.locationHelp ? (
            <LocationHelp platform={clock.feedback.locationHelp.platform} />
          ) : null}
          {status.openFromEarlierDay && !status.today ? (
            <AttentionLine>
              Your check-in from {formatWorkDate(status.openFromEarlierDay.workDate)} has no
              clock-out. A manager can add the time.
            </AttentionLine>
          ) : null}
        </div>
        <div className="min-w-0 border-brand-border border-t pt-5 md:border-s md:border-t-0 md:ps-8 md:pt-0">
          {status.today ? (
            <div className="grid gap-4">
              <TodayRecord record={status.today} timeZone={status.timeZone} />
              <TodaySessions onDelete={onDelete} status={status} />
            </div>
          ) : (
            <p className="text-brand-muted text-sm">
              Your times and the result show here after you clock in.
            </p>
          )}
          <p className="mt-4 text-[length:var(--portal-meta-size)] text-brand-muted">
            Times in {status.timeZone}.
          </p>
        </div>
      </div>
      <DeleteOwnSessionDialog
        onClose={closeDelete}
        session={deleting}
        timeZone={status.timeZone}
        workDate={status.workDate}
      />
    </Panel>
  );
}
